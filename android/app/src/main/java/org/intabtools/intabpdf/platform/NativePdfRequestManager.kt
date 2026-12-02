package org.intabtools.intabpdf.platform

import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Bounded latest-request-wins coordinator for asynchronous native PDF resolution.
 *
 * Prevents obsolete requests from piling up behind a stalled content-provider stream, guarantees
 * at-most-once callback completion, and suppresses callbacks once the plugin is destroyed.
 */
class NativePdfRequestManager(
    private val maxWorkers: Int = DEFAULT_MAX_WORKERS,
    private val onCancelActive: () -> Unit = {},
) {
    companion object {
        const val DEFAULT_MAX_WORKERS = 3
    }

    init {
        require(maxWorkers >= 1) { "maxWorkers must be >= 1" }
    }

    private class InFlightRequest(
        val cancelFlag: AtomicBoolean,
        private val deliverResult: (NativePdfResolutionResult) -> Unit,
        private val isDestroyed: () -> Boolean,
    ) {
        private val completed = AtomicBoolean(false)

        fun completeOnce(result: NativePdfResolutionResult): Boolean {
            if (!completed.compareAndSet(false, true)) {
                return false
            }
            if (isDestroyed()) {
                return false
            }
            deliverResult(result)
            return true
        }

        fun markDiscardedOnDestroy() {
            completed.set(true)
        }
    }

    private class RequestTask(
        val request: InFlightRequest,
        val work: (AtomicBoolean) -> NativePdfResolutionResult,
    )

    private val threadCounter = AtomicInteger(1)
    private val executor = ThreadPoolExecutor(
        0,
        maxWorkers,
        30L,
        TimeUnit.SECONDS,
        SynchronousQueue(),
        ThreadFactory { runnable ->
            Thread(runnable, "intab-native-pdf-${threadCounter.getAndIncrement()}").apply {
                isDaemon = true
            }
        }
    )

    private val stateLock = Any()

    @Volatile
    private var destroyed: Boolean = false

    private var activeWorkerCount: Int = 0
    private var latestRequest: InFlightRequest? = null
    private var pendingTask: RequestTask? = null

    fun submit(
        work: (AtomicBoolean) -> NativePdfResolutionResult,
        deliverResult: (NativePdfResolutionResult) -> Unit,
    ) {
        val newRequest = InFlightRequest(
            cancelFlag = AtomicBoolean(false),
            deliverResult = deliverResult,
            isDestroyed = { destroyed },
        )

        val prevLatest: InFlightRequest?
        val prevPending: RequestTask?

        synchronized(stateLock) {
            if (destroyed) {
                newRequest.markDiscardedOnDestroy()
                return
            }
            prevLatest = latestRequest
            prevPending = pendingTask
            pendingTask = null
            prevLatest?.cancelFlag?.set(true)
            prevPending?.request?.cancelFlag?.set(true)
            latestRequest = newRequest
        }

        // Cancel and settle any prior active/pending request BEFORE scheduling newTask so
        // onCancelActive() can never cancel the newly scheduled request.
        if (prevLatest != null || prevPending != null) {
            onCancelActive()
            val cancelled = cancelledResult()
            if (prevPending != null) {
                prevPending.request.completeOnce(cancelled)
            }
            if (prevLatest != null && prevLatest !== prevPending?.request) {
                prevLatest.completeOnce(cancelled)
            }
        }

        val newTask = RequestTask(newRequest, work)
        var shouldSpawnNow = false
        var alreadyCancelled = false
        var wasDestroyed = false

        synchronized(stateLock) {
            if (destroyed) {
                newRequest.markDiscardedOnDestroy()
                wasDestroyed = true
            } else if (latestRequest !== newRequest || newRequest.cancelFlag.get()) {
                alreadyCancelled = true
            } else if (activeWorkerCount < maxWorkers) {
                activeWorkerCount += 1
                shouldSpawnNow = true
            } else {
                pendingTask = newTask
            }
        }

        if (wasDestroyed) {
            return
        }
        if (alreadyCancelled) {
            newRequest.completeOnce(cancelledResult())
            return
        }

        if (shouldSpawnNow) {
            try {
                executor.execute { runWorkerLoop(newTask) }
            } catch (_: RejectedExecutionException) {
                synchronized(stateLock) {
                    activeWorkerCount = maxOf(0, activeWorkerCount - 1)
                    if (latestRequest === newRequest) {
                        latestRequest = null
                    }
                }
                newRequest.completeOnce(
                    NativePdfResolutionResult(
                        success = false,
                        errorCode = NativePdfErrorCode.READ_FAILED,
                        errorMessage = NativePdfErrorCode.READ_FAILED.userMessage,
                    )
                )
            }
        }
    }

    fun cancelActive() {
        val prevLatest: InFlightRequest?
        val prevPending: RequestTask?
        synchronized(stateLock) {
            prevLatest = latestRequest
            prevPending = pendingTask
            latestRequest = null
            pendingTask = null
            prevLatest?.cancelFlag?.set(true)
            prevPending?.request?.cancelFlag?.set(true)
        }

        onCancelActive()

        val cancelled = cancelledResult()
        if (prevPending != null) {
            prevPending.request.completeOnce(cancelled)
        }
        if (prevLatest != null && prevLatest !== prevPending?.request) {
            prevLatest.completeOnce(cancelled)
        }
    }

    fun destroy() {
        val prevLatest: InFlightRequest?
        val prevPending: RequestTask?
        synchronized(stateLock) {
            destroyed = true
            prevLatest = latestRequest
            prevPending = pendingTask
            latestRequest = null
            pendingTask = null
            prevLatest?.cancelFlag?.set(true)
            prevPending?.request?.cancelFlag?.set(true)
            prevLatest?.markDiscardedOnDestroy()
            prevPending?.request?.markDiscardedOnDestroy()
        }

        onCancelActive()
        executor.shutdownNow()
    }

    internal fun activeWorkerCountForTest(): Int {
        synchronized(stateLock) {
            return activeWorkerCount
        }
    }

    internal fun hasPendingTaskForTest(): Boolean {
        synchronized(stateLock) {
            return pendingTask != null
        }
    }

    private fun runWorkerLoop(initialTask: RequestTask) {
        var current: RequestTask? = initialTask
        while (current != null) {
            val task = current
            val result = try {
                if (destroyed || task.request.cancelFlag.get() || Thread.currentThread().isInterrupted) {
                    cancelledResult()
                } else {
                    task.work(task.request.cancelFlag)
                }
            } catch (_: Exception) {
                if (destroyed || task.request.cancelFlag.get() || Thread.currentThread().isInterrupted) {
                    cancelledResult()
                } else {
                    NativePdfResolutionResult(
                        success = false,
                        errorCode = NativePdfErrorCode.READ_FAILED,
                        errorMessage = NativePdfErrorCode.READ_FAILED.userMessage,
                    )
                }
            }

            task.request.completeOnce(result)

            synchronized(stateLock) {
                if (destroyed) {
                    if (latestRequest === task.request) {
                        latestRequest = null
                    }
                    activeWorkerCount = maxOf(0, activeWorkerCount - 1)
                    current = null
                } else {
                    val next = pendingTask
                    if (next != null) {
                        pendingTask = null
                        current = next
                    } else {
                        if (latestRequest === task.request) {
                            latestRequest = null
                        }
                        activeWorkerCount = maxOf(0, activeWorkerCount - 1)
                        current = null
                    }
                }
            }
        }
    }

    private fun cancelledResult(): NativePdfResolutionResult {
        return NativePdfResolutionResult(
            success = false,
            errorCode = NativePdfErrorCode.CANCELLED,
            errorMessage = NativePdfErrorCode.CANCELLED.userMessage,
        )
    }
}

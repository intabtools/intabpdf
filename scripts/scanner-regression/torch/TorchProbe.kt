package org.intabtools.intabpdf.scanner.ui.camera

import android.content.ContextWrapper
import androidx.arch.core.executor.ArchTaskExecutor
import androidx.arch.core.executor.TaskExecutor
import androidx.camera.core.*
import androidx.lifecycle.*
import java.lang.reflect.Proxy
import org.junit.Test
import org.junit.Assert.*

class TorchProbe {
    private inline fun <reified T> stub(crossinline f: (String, Array<out Any?>?) -> Any?) =
        Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { _, method, args -> f(method.name,args) } as T

    @Test fun cameraStateControlsTorch() {
        ArchTaskExecutor.getInstance().setDelegate(object : TaskExecutor() {
            override fun isMainThread() = true
            override fun executeOnDiskIO(r: Runnable) = r.run()
            override fun postToMainThread(r: Runnable) = r.run()
        })
        val owner = object : LifecycleOwner {
            override val lifecycle = LifecycleRegistry.createUnsafe(this)
        }
        owner.lifecycle.currentState = Lifecycle.State.STARTED
        val ctx = object : ContextWrapper(null) {
            override fun getApplicationContext() = this
            override fun getCacheDir() = java.io.File(System.getProperty("java.io.tmpdir"))
        }
        val controller = CameraPreviewController(ctx)
        val attach = CameraPreviewController::class.java.getDeclaredMethod("attachCamera",Camera::class.java,LifecycleOwner::class.java)
        attach.isAccessible = true
        val commands = mutableListOf<Boolean>()
        val control = stub<CameraControl> { name,args ->
            check(name=="enableTorch")
            commands += args!![0] as Boolean
            stub<com.google.common.util.concurrent.ListenableFuture<Void>> { method, params -> when(method){
                "get" -> throw java.util.concurrent.ExecutionException(IllegalStateException("rejected"))
                "isDone" -> true
                "isCancelled" -> false
                "addListener" -> (params!![1] as java.util.concurrent.Executor).execute(params[0] as Runnable)
                else -> error(method)
            }}
        }
        fun bind(flash:Boolean): MutableLiveData<Int> {
            val torch = MutableLiveData(TorchState.OFF)
            val state = MutableLiveData(CameraState.create(CameraState.Type.OPEN))
            val info = stub<CameraInfo> { name,_ -> when(name){
                "getCameraState" -> state
                "getTorchState" -> torch
                "hasFlashUnit" -> flash
                else -> error(name)
            }}
            val camera=stub<Camera> {name,_ -> when(name){
                "getCameraInfo" -> info
                "getCameraControl" -> control
                else -> error(name)
            }}
            attach.invoke(controller,camera,owner)
            return torch
        }
        try {
            val torch = bind(true)
            controller.toggleTorch()
            assertEquals(true,commands.last())
            assertFalse("Rejected enable must not show Flash on",controller.uiState.value.isTorchEnabled)
            torch.value = TorchState.ON
            assertTrue(controller.uiState.value.isTorchEnabled)
            controller.toggleTorch()
            assertFalse(commands.last())
            assertTrue("Rejected disable must not show Flash off",controller.uiState.value.isTorchEnabled)
            controller.unbind()
            assertFalse(torch.hasObservers())
            assertFalse(controller.uiState.value.isTorchEnabled)
            commands.clear()
            val other = bind(true)
            assertEquals(listOf(true),commands)
            assertFalse(controller.uiState.value.isTorchEnabled)
            other.value = TorchState.ON
            other.value = TorchState.OFF
            assertFalse(controller.uiState.value.isTorchEnabled)
            commands.clear()
            bind(false)
            assertFalse(other.hasObservers())
            assertFalse(controller.uiState.value.hasFlashUnit)
            controller.toggleTorch()
            assertTrue(commands.isEmpty())
        } finally {
            controller.shutdown()
            owner.lifecycle.currentState = Lifecycle.State.DESTROYED
            ArchTaskExecutor.getInstance().setDelegate(null)
        }
    }
}

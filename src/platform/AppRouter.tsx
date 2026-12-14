import { createBrowserRouter, createHashRouter, RouterProvider } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { updateHead } from '../web/pages';
import App from '../App';
import { getPlatformType } from './index';

// A data router supports blocking in-app navigation, including browser Back and Forward.
const useHashRouting =
  import.meta.env.MODE === 'desktop' ||
  import.meta.env.MODE === 'android' ||
  Capacitor.isNativePlatform();
const createRouter = useHashRouting ? createHashRouter : createBrowserRouter;
const router = createRouter([{ path: '*', element: <App /> }]);

if (import.meta.env.MODE === 'production' && !useHashRouting && getPlatformType() === 'web') {
  let current = router.state.location.pathname;
  router.subscribe(({ location }) => {
    if (current === location.pathname) return;
    current = location.pathname;
    updateHead(current);
  });
}

export default function AppRouter() {
  return <RouterProvider router={router} />;
}

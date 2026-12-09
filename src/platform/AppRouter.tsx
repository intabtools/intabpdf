import { createBrowserRouter, createHashRouter, RouterProvider } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import App from '../App';

// A data router supports blocking in-app navigation, including browser Back and Forward.
const useHashRouting =
  import.meta.env.MODE === 'desktop' ||
  import.meta.env.MODE === 'android' ||
  Capacitor.isNativePlatform();
const createRouter = useHashRouting ? createHashRouter : createBrowserRouter;
const router = createRouter([{ path: '*', element: <App /> }]);

export default function AppRouter() {
  return <RouterProvider router={router} />;
}

import '../css/app.css';
import './bootstrap';
import { initPwaEngine } from './lib/pwa';

import { createInertiaApp } from '@inertiajs/react';
import { resolvePageComponent } from 'laravel-vite-plugin/inertia-helpers';
import { createRoot } from 'react-dom/client';

initPwaEngine();

const appName = import.meta.env.VITE_APP_NAME || 'V3RNET';

createInertiaApp({
    title: (title) => `${title} - ${appName}`,
    resolve: (name) =>
        resolvePageComponent(
            `./Pages/${name}.tsx`,
            import.meta.glob('./Pages/**/*.tsx'),
        ),
    setup({ el, App, props }) {
        const root = createRoot(el);

        root.render(<App {...props} />);
    },
    progress: {
        delay: 350,
        color: '#84cc16',
        showSpinner: false,
    },
});

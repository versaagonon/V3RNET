import ApplicationLogo from '@/Components/ApplicationLogo';
import { Link, usePage } from '@inertiajs/react';
import { PropsWithChildren, useEffect } from 'react';
import { LiquidGlass } from '@liquidglass/react';
import Navbar from '@/Components/Navbar';
import Footer from '@/Components/Footer';
import { syncThemeColorMeta } from '@/lib/pwa';

export default function Guest({ children }: PropsWithChildren) {
    const page = usePage();
    const auth = (page.props as any)?.auth;

    useEffect(() => {
        const savedTheme = localStorage.getItem('theme');
        syncThemeColorMeta(savedTheme !== 'light');
    }, []);

    return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-start relative isolate overflow-x-hidden transition-colors duration-500 pt-[calc(env(safe-area-inset-top,0px)+4.5rem)] bg-neutral-950">
            {/* Keep top safe-area & status bar tinted dark over permanent dark cosmic auth backdrop */}
            <div className="fixed top-0 inset-x-0 h-[calc(env(safe-area-inset-top,0px)+3.5rem)] z-[99] bg-gradient-to-b from-neutral-950/90 via-neutral-950/60 to-transparent pointer-events-none" />

            <Navbar auth={auth} />

            <div className="fixed inset-0 z-0 pointer-events-none">
                <img
                    src="/images/background/login2.gif"
                    alt="V3RNET Background"
                    className="w-full h-full object-cover opacity-65"
                />
                <div className="absolute inset-0 bg-neutral-950/60" />
            </div>

            <div className="flex-grow flex flex-col items-center justify-center w-full px-4 sm:px-6 py-8 sm:py-12 relative z-10">
                {/* Floating logo sits directly on permanent dark background -> always crisp white + lime */}
                <div className="mb-6 sm:mb-8 animate-in fade-in slide-in-from-top-4 duration-700 mt-2">
                    <Link href="/" className="flex justify-center items-center gap-3 group">
                        <ApplicationLogo tone="light" className="scale-110 sm:scale-125" />
                    </Link>
                </div>

                <LiquidGlass
                    borderRadius={10}
                    blur={6}
                    contrast={1.1}
                    brightness={1}
                    saturation={1.2}
                    shadowIntensity={0}
                    displacementScale={1}
                    elasticity={0.6}
                    className="w-full max-w-md sm:max-w-lg overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-700 bg-white/95 dark:bg-neutral-900/90 border border-neutral-200/70 dark:border-neutral-800/80 backdrop-blur-md shadow-2xl"
                >
                    <div className="w-full px-6 py-8 sm:px-10 sm:py-10">
                        {children}
                    </div>
                </LiquidGlass>
            </div>

            <div className="w-full relative z-10">
                <Footer onDark />
            </div>
        </div>
    );
}

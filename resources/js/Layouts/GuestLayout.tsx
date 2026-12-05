import ApplicationLogo from '@/Components/ApplicationLogo';
import { Link } from '@inertiajs/react';
import { PropsWithChildren, useEffect } from 'react';
import { LiquidGlass } from '@liquidglass/react';
import Navbar from '@/Components/Navbar';
import Footer from '@/Components/Footer';

export default function Guest({ children }: PropsWithChildren) {
    useEffect(() => {
        const savedTheme = localStorage.getItem('theme');
        if (savedTheme === 'light') {
            document.documentElement.classList.remove('dark');
        } else {
            document.documentElement.classList.add('dark');
        }
    }, []);

    return (
        <div className="flex min-h-screen flex-col items-center justify-start relative isolate overflow-x-hidden transition-colors duration-500 pt-24 bg-neutral-950">
            <Navbar />

            <div className="fixed inset-0 z-0 pointer-events-none">
                <img
                    src="/images/background/login2.gif"
                    alt="V3RNET Background"
                    className="w-full h-full object-cover opacity-65"
                />
                <div className="absolute inset-0 bg-neutral-950/50" />
            </div>

            <div className="flex-grow flex flex-col items-center justify-center w-full px-4 sm:px-0 py-12 relative z-10">
                <div className="mb-6 sm:mb-8 animate-in fade-in slide-in-from-top-4 duration-700 mt-6">
                    <Link href="/" className="flex justify-center items-center gap-3 group">
                        <ApplicationLogo className="scale-125" />
                    </Link>
                </div>

                <LiquidGlass
                    borderRadius={8}
                    blur={4}
                    contrast={1.1}
                    brightness={1}
                    saturation={1.2}
                    shadowIntensity={0}
                    displacementScale={1}
                    elasticity={0.6}
                    className="w-full max-w-xl overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-700 bg-white/80 dark:bg-neutral-900/80 border border-neutral-200/50 dark:border-neutral-800/60 backdrop-blur-md"
                >
                    <div className="w-full sm:min-w-[500px] py-8 sm:py-10">
                        <div className="w-[80%] mx-auto">
                            {children}
                        </div>
                    </div>
                </LiquidGlass>
            </div>

            <div className="w-full relative z-10">
                <Footer />
            </div>
        </div>
    );
}

import { useState, type ComponentType } from 'react';
import {
    FaAmazon,
    FaApple,
    FaDiscord,
    FaFacebookF,
    FaGlobe,
    FaGoogle,
    FaInstagram,
    FaLine,
    FaLinkedinIn,
    FaLock,
    FaMeta,
    FaMicrosoft,
    FaPaypal,
    FaShieldHalved,
    FaSnapchat,
    FaSpotify,
    FaTelegram,
    FaTiktok,
    FaUber,
    FaViber,
    FaWeixin,
    FaWhatsapp,
    FaXTwitter,
    FaYahoo,
} from 'react-icons/fa6';
import {
    SiAlipay,
    SiAmericanexpress,
    SiCloudways,
    SiGmail,
    SiHuawei,
    SiKlarna,
    SiNetflix,
    SiShopee,
    SiTinder,
    SiYoutube,
} from 'react-icons/si';

interface BrandConfig {
    bg: string;
    iconColor: string;
    Icon?: ComponentType<{ className?: string }>;
    customSvg?: 'imo' | '1xbet' | 'melbet' | 'yango' | 'daraz' | 'activation';
    domain?: string;
}

const BRAND_MAP: Record<string, BrandConfig> = {
    whatsapp: {
        bg: 'bg-[#25D366]/15 border-[#25D366]/35',
        iconColor: 'text-[#25D366]',
        Icon: FaWhatsapp,
        domain: 'whatsapp.com',
    },
    facebook: {
        bg: 'bg-[#1877F2]/15 border-[#1877F2]/35',
        iconColor: 'text-[#1877F2]',
        Icon: FaFacebookF,
        domain: 'facebook.com',
    },
    instagram: {
        bg: 'bg-gradient-to-br from-[#F58529]/20 via-[#DD2A7B]/20 to-[#8134AF]/20 border-[#DD2A7B]/35',
        iconColor: 'text-[#E4405F]',
        Icon: FaInstagram,
        domain: 'instagram.com',
    },
    telegram: {
        bg: 'bg-[#26A5E4]/15 border-[#26A5E4]/35',
        iconColor: 'text-[#26A5E4]',
        Icon: FaTelegram,
        domain: 'telegram.org',
    },
    imo: {
        bg: 'bg-[#0088FF]/15 border-[#0088FF]/35',
        iconColor: 'text-[#0088FF]',
        customSvg: 'imo',
        domain: 'imo.im',
    },
    klarna: {
        bg: 'bg-[#FFB3C7]/20 border-[#FFB3C7]/45',
        iconColor: 'text-[#FFB3C7]',
        Icon: SiKlarna,
        domain: 'klarna.com',
    },
    alipay: {
        bg: 'bg-[#1677FF]/15 border-[#1677FF]/35',
        iconColor: 'text-[#1677FF]',
        Icon: SiAlipay,
        domain: 'alipay.com',
    },
    cloudways: {
        bg: 'bg-[#2C39BD]/20 border-[#4A60FF]/40',
        iconColor: 'text-[#6D82FF]',
        Icon: SiCloudways,
        domain: 'cloudways.com',
    },
    meta: {
        bg: 'bg-[#0081FB]/15 border-[#0081FB]/35',
        iconColor: 'text-[#0081FB]',
        Icon: FaMeta,
        domain: 'meta.com',
    },
    apple: {
        bg: 'bg-neutral-200/80 dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700',
        iconColor: 'text-neutral-900 dark:text-white',
        Icon: FaApple,
        domain: 'apple.com',
    },
    uber: {
        bg: 'bg-neutral-900 dark:bg-neutral-800 border-neutral-700',
        iconColor: 'text-white',
        Icon: FaUber,
        domain: 'uber.com',
    },
    paypal: {
        bg: 'bg-[#0079C1]/15 border-[#0079C1]/35',
        iconColor: 'text-[#009CDE]',
        Icon: FaPaypal,
        domain: 'paypal.com',
    },
    microsoft: {
        bg: 'bg-[#00A4EF]/15 border-[#00A4EF]/35',
        iconColor: 'text-[#00A4EF]',
        Icon: FaMicrosoft,
        domain: 'microsoft.com',
    },
    msverify: {
        bg: 'bg-[#00A4EF]/15 border-[#00A4EF]/35',
        iconColor: 'text-[#00A4EF]',
        Icon: FaMicrosoft,
        domain: 'microsoft.com',
    },
    tiktok: {
        bg: 'bg-[#FE2C55]/15 border-[#25F4EE]/35',
        iconColor: 'text-[#25F4EE]',
        Icon: FaTiktok,
        domain: 'tiktok.com',
    },
    tinder: {
        bg: 'bg-[#FE3C72]/15 border-[#FE3C72]/35',
        iconColor: 'text-[#FE3C72]',
        Icon: SiTinder,
        domain: 'tinder.com',
    },
    shopee: {
        bg: 'bg-[#EE4D2D]/15 border-[#EE4D2D]/35',
        iconColor: 'text-[#EE4D2D]',
        Icon: SiShopee,
        domain: 'shopee.com',
    },
    huawei: {
        bg: 'bg-[#CF0A2C]/15 border-[#CF0A2C]/35',
        iconColor: 'text-[#CF0A2C]',
        Icon: SiHuawei,
        domain: 'huawei.com',
    },
    amex: {
        bg: 'bg-[#006FCF]/15 border-[#006FCF]/35',
        iconColor: 'text-[#2E96FF]',
        Icon: SiAmericanexpress,
        domain: 'americanexpress.com',
    },
    google: {
        bg: 'bg-[#4285F4]/15 border-[#4285F4]/35',
        iconColor: 'text-[#4285F4]',
        Icon: FaGoogle,
        domain: 'google.com',
    },
    gmail: {
        bg: 'bg-[#EA4335]/15 border-[#EA4335]/35',
        iconColor: 'text-[#EA4335]',
        Icon: SiGmail,
        domain: 'gmail.com',
    },
    youtube: {
        bg: 'bg-[#FF0000]/15 border-[#FF0000]/35',
        iconColor: 'text-[#FF0000]',
        Icon: SiYoutube,
        domain: 'youtube.com',
    },
    twitter: {
        bg: 'bg-neutral-800 border-neutral-700',
        iconColor: 'text-white',
        Icon: FaXTwitter,
        domain: 'x.com',
    },
    x: {
        bg: 'bg-neutral-800 border-neutral-700',
        iconColor: 'text-white',
        Icon: FaXTwitter,
        domain: 'x.com',
    },
    twverify: {
        bg: 'bg-sky-500/15 border-sky-500/35',
        iconColor: 'text-sky-400',
        Icon: FaXTwitter,
        domain: 'x.com',
    },
    discord: {
        bg: 'bg-[#5865F2]/15 border-[#5865F2]/35',
        iconColor: 'text-[#5865F2]',
        Icon: FaDiscord,
        domain: 'discord.com',
    },
    snapchat: {
        bg: 'bg-[#FFFC00]/15 border-[#FFFC00]/40',
        iconColor: 'text-[#FFFC00]',
        Icon: FaSnapchat,
        domain: 'snapchat.com',
    },
    netflix: {
        bg: 'bg-[#E50914]/15 border-[#E50914]/35',
        iconColor: 'text-[#E50914]',
        Icon: SiNetflix,
        domain: 'netflix.com',
    },
    amazon: {
        bg: 'bg-[#FF9900]/15 border-[#FF9900]/35',
        iconColor: 'text-[#FF9900]',
        Icon: FaAmazon,
        domain: 'amazon.com',
    },
    spotify: {
        bg: 'bg-[#1DB954]/15 border-[#1DB954]/35',
        iconColor: 'text-[#1DB954]',
        Icon: FaSpotify,
        domain: 'spotify.com',
    },
    linkedin: {
        bg: 'bg-[#0A66C2]/15 border-[#0A66C2]/35',
        iconColor: 'text-[#0A66C2]',
        Icon: FaLinkedinIn,
        domain: 'linkedin.com',
    },
    line: {
        bg: 'bg-[#00C300]/15 border-[#00C300]/35',
        iconColor: 'text-[#00C300]',
        Icon: FaLine,
        domain: 'line.me',
    },
    viber: {
        bg: 'bg-[#7360F2]/15 border-[#7360F2]/35',
        iconColor: 'text-[#7360F2]',
        Icon: FaViber,
        domain: 'viber.com',
    },
    wechat: {
        bg: 'bg-[#07C160]/15 border-[#07C160]/35',
        iconColor: 'text-[#07C160]',
        Icon: FaWeixin,
        domain: 'wechat.com',
    },
    yahoo: {
        bg: 'bg-[#6001D2]/15 border-[#6001D2]/35',
        iconColor: 'text-[#8E3BFF]',
        Icon: FaYahoo,
        domain: 'yahoo.com',
    },
    '1xbet': {
        bg: 'bg-[#1A568C]/20 border-[#2896D3]/40',
        iconColor: 'text-[#38B6FF]',
        customSvg: '1xbet',
        domain: '1xbet.com',
    },
    melbet: {
        bg: 'bg-[#FFB800]/15 border-[#FFB800]/35',
        iconColor: 'text-[#FFB800]',
        customSvg: 'melbet',
        domain: 'melbet.com',
    },
    yango: {
        bg: 'bg-[#FF0000]/15 border-[#FF0000]/35',
        iconColor: 'text-[#FF2E2E]',
        customSvg: 'yango',
        domain: 'yango.com',
    },
    daraz: {
        bg: 'bg-[#F85606]/15 border-[#F85606]/35',
        iconColor: 'text-[#F85606]',
        customSvg: 'daraz',
        domain: 'daraz.com',
    },
    authmsg: {
        bg: 'bg-lime-500/15 border-lime-500/35',
        iconColor: 'text-lime-400',
        Icon: FaShieldHalved,
    },
    verify: {
        bg: 'bg-emerald-500/15 border-emerald-500/35',
        iconColor: 'text-emerald-400',
        Icon: FaShieldHalved,
    },
    activation: {
        bg: 'bg-cyan-500/15 border-cyan-500/35',
        iconColor: 'text-cyan-400',
        customSvg: 'activation',
    },
    '*****': {
        bg: 'bg-amber-500/15 border-amber-500/35',
        iconColor: 'text-amber-400',
        Icon: FaLock,
    },
    other: {
        bg: 'bg-neutral-500/15 border-neutral-500/30',
        iconColor: 'text-neutral-400',
        Icon: FaGlobe,
    },
};

function renderCustomSvg(type: BrandConfig['customSvg'], className: string) {
    switch (type) {
        case 'imo':
            return (
                <svg viewBox="0 0 24 24" className={className} fill="currentColor">
                    <path d="M12 2C6.48 2 2 6.03 2 11c0 2.55 1.18 4.85 3.08 6.49L4.2 21.6l4.02-1.8c1.19.45 2.47.7 3.78.7 5.52 0 10-4.03 10-9S17.52 2 12 2zm-4.1 11.4H6.5V8.6h1.4v4.8zm6.3 0h-1.4v-2.7c0-.55-.35-.9-.82-.9-.5 0-.83.35-.83.9v2.7H9.75V8.6h1.35v.55c.3-.4.8-.65 1.38-.65.98 0 1.72.72 1.72 1.85v3.05zm3.35.12c-1.38 0-2.4-1.02-2.4-2.5s1.02-2.5 2.4-2.5 2.4 1.02 2.4 2.5-1.02 2.5-2.4 2.5zm0-3.7c-.62 0-1.05.48-1.05 1.2s.43 1.2 1.05 1.2 1.05-.48 1.05-1.2-.43-1.2-1.05-1.2z" />
                </svg>
            );
        case '1xbet':
            return (
                <svg viewBox="0 0 24 24" className={className} fill="currentColor">
                    <text x="12" y="15.5" textAnchor="middle" fontSize="9.5" fontWeight="900" fontFamily="sans-serif">
                        1X
                    </text>
                </svg>
            );
        case 'melbet':
            return (
                <svg viewBox="0 0 24 24" className={className} fill="currentColor">
                    <text x="12" y="15.5" textAnchor="middle" fontSize="9.5" fontWeight="900" fontFamily="sans-serif">
                        MB
                    </text>
                </svg>
            );
        case 'yango':
            return (
                <svg viewBox="0 0 24 24" className={className} fill="currentColor">
                    <path d="M13.8 19.5h-2.9v-5.6L6.6 4.5h3.2l2.6 6.2 2.7-6.2h3.1l-4.4 9.4v5.6z" />
                </svg>
            );
        case 'daraz':
            return (
                <svg viewBox="0 0 24 24" className={className} fill="currentColor">
                    <path d="M6 5h5.8c4.2 0 7.2 2.8 7.2 7s-3 7-7.2 7H6V5zm3.2 2.8v8.4h2.5c2.4 0 4-1.6 4-4.2s-1.6-4.2-4-4.2H9.2z" />
                </svg>
            );
        case 'activation':
            return (
                <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
                </svg>
            );
        default:
            return null;
    }
}

export default function ServiceLogo({
    service,
    size = 'md',
}: {
    service: string;
    size?: 'sm' | 'md' | 'lg';
}) {
    const [imgStage, setImgStage] = useState<'simple' | 'favicon' | 'fallback'>('simple');
    const raw = String(service ?? 'OTHER').trim() || 'OTHER';
    const key = raw.toLowerCase();
    const cfg = BRAND_MAP[key];

    const boxClass =
        size === 'sm'
            ? 'w-7 h-7 rounded'
            : size === 'lg'
            ? 'w-12 h-12 rounded-md'
            : 'w-11 h-11 rounded-md';

    const iconClass =
        size === 'sm'
            ? 'w-3.5 h-3.5'
            : size === 'lg'
            ? 'w-6 h-6'
            : 'w-5 h-5';

    // 1. Exact bundled vector logo match
    if (cfg) {
        const IconComp = cfg.Icon;
        return (
            <div
                className={`${boxClass} border flex items-center justify-center flex-shrink-0 ${cfg.bg} ${cfg.iconColor}`}
                title={raw}
            >
                {IconComp ? <IconComp className={iconClass} /> : renderCustomSvg(cfg.customSvg, iconClass)}
            </div>
        );
    }

    // 2. Dynamic external brand icon fetch for unmapped services (simpleicons CDN -> favicon -> Globe fallback)
    const slug = key.replace(/[^a-z0-9]/g, '');
    if (slug && imgStage !== 'fallback') {
        const src =
            imgStage === 'simple'
                ? `https://cdn.simpleicons.org/${slug}`
                : `https://www.google.com/s2/favicons?domain=${slug}.com&sz=64`;

        return (
            <div
                className={`${boxClass} border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-950 flex items-center justify-center flex-shrink-0 overflow-hidden`}
                title={raw}
            >
                <img
                    src={src}
                    alt={raw}
                    className={`${iconClass} object-contain`}
                    loading="lazy"
                    onError={() => {
                        setImgStage((prev) => (prev === 'simple' ? 'favicon' : 'fallback'));
                    }}
                />
            </div>
        );
    }

    // 3. Final vector fallback
    return (
        <div
            className={`${boxClass} border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-800 text-neutral-400 flex items-center justify-center flex-shrink-0`}
            title={raw}
        >
            <FaGlobe className={iconClass} />
        </div>
    );
}

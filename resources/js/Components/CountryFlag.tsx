import * as Flags from 'country-flag-icons/react/3x2';
import { Globe } from 'lucide-react';

interface CountryFlagProps {
    iso?: string;
    country?: string;
    className?: string;
}

const COUNTRY_NAME_FALLBACK_ISO: Record<string, string> = {
    'ivory coast': 'CI',
    "cote d'ivoire": 'CI',
    armenia: 'AM',
    eritrea: 'ER',
    lesotho: 'LS',
    mozambique: 'MZ',
    lebanon: 'LB',
    malawi: 'MW',
    zambia: 'ZM',
    'burkina faso': 'BF',
    benin: 'BJ',
    rwanda: 'RW',
    morocco: 'MA',
    chad: 'TD',
    madagascar: 'MG',
    ukraine: 'UA',
    zimbabwe: 'ZW',
    uzbekistan: 'UZ',
    kyrgyzstan: 'KG',
    tajikistan: 'TJ',
    cambodia: 'KH',
    kenya: 'KE',
    tanzania: 'TZ',
    bangladesh: 'BD',
    nigeria: 'NG',
    'sierra leone': 'SL',
    togo: 'TG',
    niger: 'NE',
    guinea: 'GN',
    mali: 'ML',
    sudan: 'SD',
    'central african rep': 'CF',
    'central african republic': 'CF',
    algeria: 'DZ',
    honduras: 'HN',
    bolivia: 'BO',
    ecuador: 'EC',
    uruguay: 'UY',
    iraq: 'IQ',
    kuwait: 'KW',
    oman: 'OM',
    maldives: 'MV',
    nepal: 'NP',
    belarus: 'BY',
    'dr congo': 'CD',
    congo: 'CD',
    cameroon: 'CM',
    myanmar: 'MM',
    pakistan: 'PK',
    thailand: 'TH',
    indonesia: 'ID',
    malaysia: 'MY',
    venezuela: 'VE',
    peru: 'PE',
    germany: 'DE',
    denmark: 'DK',
    'united kingdom': 'GB',
    uk: 'GB',
    italy: 'IT',
    egypt: 'EG',
    russia: 'RU',
    'russia / kazakhstan': 'RU',
    kazakhstan: 'KZ',
    usa: 'US',
    'united states': 'US',
    'usa / canada': 'US',
    canada: 'CA',
    'trinidad & tobago': 'TT',
    'trinidad and tobago': 'TT',
};

export default function CountryFlag({ iso, country, className = 'w-5 h-3.5 rounded-[2px] flex-shrink-0 object-cover shadow-sm' }: CountryFlagProps) {
    const safeCountry = String(country ?? '');
    const rawIso = String(iso ?? '').trim().toUpperCase();
    const mappedIso =
        rawIso && rawIso !== 'UN'
            ? rawIso
            : COUNTRY_NAME_FALLBACK_ISO[safeCountry.trim().toLowerCase()] || '';

    const FlagIcon = mappedIso
        ? (Flags as unknown as Record<string, typeof Flags.US>)[mappedIso]
        : undefined;

    if (!FlagIcon) {
        return <Globe size={13} className="text-cyan-400 flex-shrink-0" aria-label={safeCountry || 'Global'} />;
    }

    return <FlagIcon title={safeCountry || mappedIso} className={className} />;
}

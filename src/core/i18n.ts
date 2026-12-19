import type { Locale } from './settings';

export interface Messages {
  navEncode: string;
  navRestore: string;
  navHistory: string;
  navDiff: string;
  navVerify: string;
  navFormats: string;
  navSettings: string;
  searchPlaceholder: string;
  copy: string;
  copied: string;
  paste: string;
  clear: string;
  download: string;
  uploadFile: string;
  detectAndRestore: string;
  encodeTitle: string;
  encodeSubtitle: string;
  restoreTitle: string;
  restoreSubtitle: string;
  historyTitle: string;
  diffTitle: string;
  verifyTitle: string;
  formatsTitle: string;
  settingsTitle: string;
  offlineBanner: string;
  installApp: string;
  draftRecovered: string;
  dismiss: string;
  restoreDraft: string;
  sandboxNotice: string;
  generationBriefWarning: string;
  localOnlyBadge: string;
}

const EN: Messages = {
  navEncode: 'Encode',
  navRestore: 'Restore',
  navHistory: 'History',
  navDiff: 'Diff',
  navVerify: 'Verify',
  navFormats: 'Formats',
  navSettings: 'Settings',
  searchPlaceholder: 'Search commands…',
  copy: 'Copy',
  copied: 'Copied',
  paste: 'Paste',
  clear: 'Clear',
  download: 'Download',
  uploadFile: 'Upload file',
  detectAndRestore: 'Detect & restore',
  encodeTitle: 'Encode file to text',
  encodeSubtitle: 'Convert any file into a verifiable package, native text, Data URL, Raw Base64, or SVG wrapper locally.',
  restoreTitle: 'Restore any file from text',
  restoreSubtitle: 'Paste a package, HTML animation, SVG, Data URL, Base64, AI JSON wrapper, or video brief.',
  historyTitle: 'Archive history',
  diffTitle: 'Compare & diff',
  verifyTitle: 'Verification suite',
  formatsTitle: 'Format matrix',
  settingsTitle: 'Settings',
  offlineBanner: 'Offline — local processing remains available.',
  installApp: 'Install app',
  draftRecovered: 'Unsaved restore draft recovered from your last session.',
  dismiss: 'Dismiss',
  restoreDraft: 'Keep draft',
  sandboxNotice: 'Running untrusted code inside a restricted sandbox (no same-origin access).',
  generationBriefWarning: 'This is a generation brief, not a video file.',
  localOnlyBadge: 'Local only',
};

const HI: Messages = {
  ...EN,
  navEncode: 'एन्कोड',
  navRestore: 'पुनर्स्थापित करें',
  navHistory: 'इतिहास',
  navDiff: 'तुलना',
  navVerify: 'सत्यापित करें',
  navFormats: 'प्रारूप',
  navSettings: 'सेटिंग्स',
  searchPlaceholder: 'कमांड खोजें…',
  copy: 'कॉपी',
  copied: 'कॉपी हुआ',
  paste: 'पेस्ट',
  clear: 'साफ़ करें',
  download: 'डाउनलोड',
  uploadFile: 'फ़ाइल अपलोड करें',
  detectAndRestore: 'पहचानें और पुनर्स्थापित करें',
  encodeTitle: 'फ़ाइल को टेक्स्ट में बदलें',
  restoreTitle: 'टेक्स्ट से कोई भी फ़ाइल पुनर्स्थापित करें',
  historyTitle: 'आर्काइव इतिहास',
  diffTitle: 'तुलना और अंतर',
  verifyTitle: 'सत्यापन सूट',
  formatsTitle: 'फ़ॉर्मेट मैट्रिक्स',
  settingsTitle: 'सेटिंग्स',
  offlineBanner: 'ऑफ़लाइन — स्थानीय प्रोसेसिंग उपलब्ध है।',
  installApp: 'ऐप इंस्टॉल करें',
  generationBriefWarning: 'यह एक जनरेशन ब्रीफ़ है, वीडियो फ़ाइल नहीं।',
  localOnlyBadge: 'केवल स्थानीय',
};

const GU: Messages = {
  ...EN,
  navEncode: 'એન્કોડ',
  navRestore: 'પુનઃસ્થાપિત',
  navHistory: 'ઇતિહાસ',
  navDiff: 'સરખામણી',
  navVerify: 'ચકાસો',
  navFormats: 'ફોર્મેટ',
  navSettings: 'સેટિંગ્સ',
  searchPlaceholder: 'આદેશો શોધો…',
  copy: 'કોપી',
  copied: 'કોપી થયું',
  paste: 'પેસ્ટ',
  clear: 'સાફ કરો',
  download: 'ડાઉનલોડ',
  uploadFile: 'ફાઇલ અપલોડ',
  detectAndRestore: 'ઓળખો અને પુનઃસ્થાપિત કરો',
  encodeTitle: 'ફાઇલને ટેક્સ્ટમાં બદલો',
  restoreTitle: 'ટેક્સ્ટમાંથી કોઈપણ ફાઇલ પુનઃસ્થાપિત કરો',
  historyTitle: 'આર્કાઇવ ઇતિહાસ',
  diffTitle: 'સરખામણી અને તફાવત',
  verifyTitle: 'ચકાસણી સૂટ',
  formatsTitle: 'ફોર્મેટ મેટ્રિક્સ',
  settingsTitle: 'સેટિંગ્સ',
  offlineBanner: 'ઓફલાઇન — સ્થાનિક પ્રોસેસિંગ ઉપલબ્ધ છે.',
  installApp: 'એપ ઇન્સ્ટોલ',
  generationBriefWarning: 'આ એક જનરેશન બ્રીફ છે, વિડિઓ ફાઇલ નથી.',
  localOnlyBadge: 'માત્ર સ્થાનિક',
};

const DICTS: Record<Locale, Messages> = { en: EN, hi: HI, gu: GU };

export function getMessages(locale: Locale): Messages {
  return DICTS[locale] || EN;
}

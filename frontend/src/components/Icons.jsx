const I = ({ children, ...p }) => <svg viewBox="0 0 24 24" aria-hidden="true" {...p}>{children}</svg>;
export const IconHome = (p) => <I {...p}><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" /></I>;
export const IconPeople = (p) => <I {...p}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-5-6.3" /></I>;
export const IconMap = (p) => <I {...p}><path d="M9 4l6 2 6-2v14l-6 2-6-2-6 2V6z" /><path d="M9 4v14M15 6v14" /></I>;
export const IconRoute = (p) => <I {...p}><path d="M4 19c0-8 16-4 16-13" /><circle cx="4" cy="19" r="2" /><circle cx="20" cy="6" r="2" /></I>;
export const IconCheck = (p) => <I {...p}><path d="M20 6L9 17l-5-5" /></I>;
export const IconClock = (p) => <I {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></I>;
export const IconFlame = (p) => <I {...p}><path d="M12 3c3 4 6 6 6 11a6 6 0 0 1-12 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4 1-7 2-10z" /></I>;
export const IconRefresh = (p) => <I {...p}><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></I>;
export const IconPhone = (p) => <I {...p}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></I>;
export const IconNav = (p) => <I {...p}><path d="M3 11l18-8-8 18-2-8z" /></I>;
export const IconPlus = (p) => <I {...p}><path d="M12 5v14M5 12h14" /></I>;
export const IconX = (p) => <I {...p}><path d="M6 6l12 12M18 6L6 18" /></I>;
export const IconContacts = (p) => <I {...p}><rect x="5" y="3" width="15" height="18" rx="2" /><circle cx="12.5" cy="10" r="2.8" /><path d="M8 17a4.5 4.5 0 0 1 9 0M3 7h3M3 12h3M3 17h3" /></I>;
export const IconMail = (p) => <I {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></I>;
export const IconChat = (p) => <I {...p}><path d="M4 5h16v11H9l-5 4z" /></I>;
export const IconDownload = (p) => <I {...p}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></I>;
export const IconUpload = (p) => <I {...p}><path d="M12 16V5M7 10l5-5 5 5M5 20h14" /></I>;
export const IconLink = (p) => <I {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></I>;
export const IconSearch = (p) => <I {...p}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></I>;
export const Logo = ({ size = 40 }) => <img src="/brand/gomichi-icon.svg" alt="GoMichi" width={size} height={size} style={{ display: 'block' }} />;
// White-lettered logo on dark screens, navy-lettered logo on light ones.
export const Lockup = ({ className = 'brand-lockup' }) => (<>
  <img src="/brand/gomichi-logo-reverse.svg" alt="GoMichi — Plan. Visit. Grow." className={`${className} logo-on-dark`} />
  <img src="/brand/gomichi-logo.svg" alt="" aria-hidden="true" className={`${className} logo-on-light`} />
</>);
export const IconReceipt = (p) => <I {...p}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></I>;

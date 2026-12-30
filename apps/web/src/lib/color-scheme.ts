/** Shared by the server (the inline script) and the header switch. */
export type Scheme = 'system' | 'light' | 'dark'
export const SCHEME_KEY = 'portalgoo-color-scheme'

/** Inline script for <head>, so the right class is set before the first paint. */
export function colorSchemeScript(siteDefault: Scheme) {
  return `(()=>{try{var s=localStorage.getItem(${JSON.stringify(SCHEME_KEY)})||${JSON.stringify(siteDefault)};var d=s==='dark'||(s==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'}catch(e){}})()`
}

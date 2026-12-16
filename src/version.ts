declare const __APP_VERSION__: string

/** The app version from package.json, e.g. "1.1.2". */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

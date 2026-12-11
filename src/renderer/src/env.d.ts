declare module '*.css'
declare module '*.md?raw' {
  const text: string
  export default text
}
/** package.json's version, built in */
declare const __APP_VERSION__: string

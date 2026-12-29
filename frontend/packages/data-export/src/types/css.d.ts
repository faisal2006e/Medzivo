/**
 * Side-effect CSS imports: the export modal imports flatpickr's light theme
 * for its date pickers. Every bundler in use here (Vite) handles these;
 * TypeScript needs to be told.
 */
declare module '*.css';

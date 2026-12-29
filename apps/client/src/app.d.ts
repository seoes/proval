// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
    namespace App {
        // interface Error {}
        // interface Locals {}
        // interface PageData {}
        // interface PageState {}
        // interface Platform {}
    }

    interface ImportMetaEnv {
        readonly PROVAL_DEMO_BUILD: boolean;
    }

    const __PROVAL_VERSION__: string;
}

export {};

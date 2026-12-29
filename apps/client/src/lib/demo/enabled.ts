export function isDemoMode(): boolean {
    return import.meta.env.PROVAL_DEMO_BUILD;
}

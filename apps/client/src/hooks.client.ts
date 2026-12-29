if (import.meta.env.PROVAL_DEMO_BUILD) {
    void import("$lib/demo/plausible.js").then((module) => {
        module.loadPlausible();
    });
}

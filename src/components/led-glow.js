// Wokwi's LED fades only the outer part of its glow with `brightness` and keeps
// a bright white centre, so a dimmed LED looked almost as bright as a full one.
// This fades and shrinks the whole glow with the PWM level instead, from a
// faint glow at the lowest levels to a wide one at full brightness.

// A lit LED never fades out completely, so the lowest PWM levels still show.
export const DIMMEST_GLOW = .12;

/** How strongly the glow shows for a brightness from 0 to 1. */
export function ledGlowOpacity(brightness) {
    const level = Number(brightness);
    if (!Number.isFinite(level)) return 1;
    return Math.min(1, Math.max(DIMMEST_GLOW, level));
}

/** How far the glow spreads: Wokwi's own size at half brightness, larger above it. */
export function ledGlowScale(brightness) {
    return .7 + .6 * ledGlowOpacity(brightness);
}

export function installLedGlow(registry = globalThis.customElements) {
    const LedElement = registry?.get('wokwi-led');
    if (!LedElement || LedElement.prototype.__eleraGlow) return;
    const updated = LedElement.prototype.updated;
    Object.defineProperty(LedElement.prototype, '__eleraGlow', { value: true });
    LedElement.prototype.updated = function eleraLedUpdated(changed) {
        updated?.call(this, changed);
        // Each render rewrites the group's style attribute, so the fade is set again after it.
        const light = this.renderRoot?.querySelector('.light');
        if (!light) return;
        const glow = ledGlowOpacity(this.brightness);
        light.style.opacity = String(glow);
        // A brighter LED also throws its glow further, so the change reads at a glance.
        light.style.transformOrigin = '8px 10px';
        light.style.transform = `scale(${ledGlowScale(this.brightness)})`;
    };
}

installLedGlow();

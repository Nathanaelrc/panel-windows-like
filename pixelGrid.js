// Helpers that keep sizes on whole physical pixels at fractional scales
// (e.g. 1.25), where half pixels make icons blurry and text look jagged.

const EPSILON = 1e-6;

function isWholePixel(size, scale) {
    const physical = size * scale;
    return Math.abs(physical - Math.round(physical)) < EPSILON;
}

// Nearest integer logical size whose physical size is a whole number,
// preferring the smaller candidate so icons never grow past their slot.
export function snapIconSize(size, scale = 1) {
    size = Math.round(size);
    if (!(scale > 0) || isWholePixel(size, scale))
        return size;
    for (let delta = 1; delta <= 8; delta++) {
        if (size - delta > 0 && isWholePixel(size - delta, scale))
            return size - delta;
        if (isWholePixel(size + delta, scale))
            return size + delta;
    }
    return size;
}

// Logical length (possibly fractional) that renders as whole physical pixels.
export function snapLength(size, scale = 1) {
    if (!(scale > 0))
        return size;
    return Math.max(1, Math.round(size * scale)) / scale;
}

// Logical shift that moves `position` (relative to the monitor origin) onto
// the nearest physical pixel boundary.
export function pixelOffset(position, scale = 1) {
    if (!(scale > 0))
        return 0;
    const physical = position * scale;
    const offset = (Math.round(physical) - physical) / scale;
    return Math.abs(offset) < EPSILON ? 0 : offset;
}

export function formatPx(size) {
    return `${Number(size.toFixed(4))}px`;
}

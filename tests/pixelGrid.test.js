import {formatPx, pixelOffset, snapIconSize, snapLength} from '../pixelGrid.js';

function equal(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected}, received ${actual}`);
}

equal(snapIconSize(30, 1.25), 28, 'icon at 125% snaps to 35 physical pixels');
equal(snapIconSize(26, 1.25), 24, 'launcher at 125% snaps down');
equal(snapIconSize(32, 1.25), 32, 'whole pixel size is kept');
equal(snapIconSize(31, 1.5), 30, 'icon at 150% snaps to even size');
equal(snapIconSize(30, 1), 30, 'integer scale is untouched');
equal(snapIconSize(30, 2), 30, 'hidpi scale is untouched');
equal(formatPx(snapLength(10, 1.25)), '10.4px', 'font at 125% lands on 13 physical pixels');
equal(formatPx(snapLength(12, 1.25)), '12px', 'whole pixel font is kept');
equal(formatPx(snapLength(11, 1.75)), '10.8571px', 'font at 175% lands on 19 physical pixels');
equal(pixelOffset(42, 1.25), 0.4, 'half pixel position moves to 53 physical pixels');
equal(pixelOffset(41, 1.25), -0.2, 'position snaps to 51 physical pixels');
equal(pixelOffset(44, 1.25), 0, 'aligned position is untouched');
equal(pixelOffset(10.5, 1), 0.5, 'integer scale aligns to whole pixels');

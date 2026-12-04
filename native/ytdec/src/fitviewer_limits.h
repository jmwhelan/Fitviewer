// SPDX-License-Identifier: GPL-3.0-or-later
/* Fit Viewer input/resource bounds; not applied to the original RideTube target. */
#ifndef FITVIEWER_LIMITS_H
#define FITVIEWER_LIMITS_H
#include <stdint.h>
#define FITVIEWER_MAX_INPUT_WIDTH 2560
#define FITVIEWER_MAX_INPUT_HEIGHT 1440
#define FITVIEWER_MAX_SURFACE_BYTES (UINT64_C(128) * 1024 * 1024)
static inline int fitviewer_source_size(uint32_t w, uint32_t h)
{
    return w >= 16 && h >= 16 && w <= FITVIEWER_MAX_INPUT_WIDTH &&
        h <= FITVIEWER_MAX_INPUT_HEIGHT && !(w & 1) && !(h & 1);
}
/* Estimated NV12 plane storage, not a claim about total driver/GPU memory. */
static inline int fitviewer_surface_pool(uint32_t w, uint32_t h, uint32_t count)
{
    return fitviewer_source_size(w, h) && count > 0 && count <= 64 &&
        (uint64_t)w * h * 3 / 2 * count <= FITVIEWER_MAX_SURFACE_BYTES;
}
#endif

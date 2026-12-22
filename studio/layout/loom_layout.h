#pragma once
#include <stdint.h>
typedef struct { float x, y, w, h; } LoomRect;
typedef enum { LoomRow, LoomColumn, LoomOverlay, LoomLeaf } LoomAxis;
typedef enum { LoomAuto, LoomFixed, LoomPercent, LoomFill, LoomHug } LoomSizing;
typedef enum { LoomStart, LoomCenter, LoomEnd, LoomStretch, LoomBetween } LoomAlignment;
typedef struct { int32_t kind; float value; } LoomDimension;
typedef struct {
    int32_t parent, axis, align, justify;
    LoomDimension width, height;
    float gap, padding, minimum, insetX, insetY;
    int32_t spacer, measure, divider;
} LoomStyle;
typedef void (*LoomMeasure)(void *context, int32_t index, float width, float *outWidth, float *outHeight);
// Input is preorder. Results are in world coordinates and keep the same indices.
void *loom_layout(const LoomStyle *styles, int32_t count, float width, float height,
                  void *context, LoomMeasure measure, LoomRect *rects);
void *loom_index(const LoomRect *rects, int32_t count);
int32_t loom_visible(const void *index, LoomRect viewport, int32_t *visible, int32_t capacity);
void loom_free(void *index);

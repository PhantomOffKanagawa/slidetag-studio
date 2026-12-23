#ifndef SLIDETAG_RING_H
#define SLIDETAG_RING_H
#include <stdint.h>
// One trusted platform event, scoped to this invocation. No BLE client may
// populate these fields. R30 does not expose a confirmed owner signal yet.
struct ring_context {
    uint32_t origin;
    uint32_t owner_confirmed;
    const uint8_t *a;
    const uint8_t *b;
    uint32_t player_idle;
};

unsigned r30_after_read(unsigned group, uint8_t *copy, unsigned size, const struct ring_context *ctx);
#endif

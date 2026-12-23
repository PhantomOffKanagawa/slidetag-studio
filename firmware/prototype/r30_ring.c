// Offline ARM integration. Called on a per-request copy after a successful
// storage read. No persistent writes. Unknown requests keep the original copy.
#include <stdint.h>

int active_slot(const uint8_t *a, const uint8_t *b);

enum origin {
    HUB_RING = 1, FIND_MY_RING = 2, FIXED_RING = 3, SEPARATED_RING = 4
};

// One trusted platform event, scoped to this invocation. No BLE client may
// populate these fields. R30 does not expose a confirmed owner signal yet.
struct ring_context {
    uint32_t origin;
    uint32_t owner_confirmed;
    const uint8_t *a;
    const uint8_t *b;
};

static unsigned get16(const uint8_t *p) {
    return p[0] | (p[1] << 8);
}

static void set16(uint8_t *p, unsigned v) {
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
}

// The return value preserves the successful read for every fallback path.
__attribute__((used,noinline))
unsigned r30_after_read(unsigned group, uint8_t *copy, unsigned size,
                        const struct ring_context *ctx) {
    if (!ctx || ctx->owner_confirmed != 1 ||
        (ctx->origin != HUB_RING && ctx->origin != FIND_MY_RING) ||
        group != 0x88 || size != 196 || !copy || copy[0] != 30 ||
        copy[1] != 0 || copy[2] != 18 || copy[3] != 60 ||
        !ctx->a || !ctx->b) return 1;

    int slot = active_slot(ctx->a, ctx->b);
    if (slot < 0) return 1;
    const uint8_t *s = slot ? ctx->b : ctx->a;
    // active_slot validates the full payload, CRC, length and duration.
    // The emulator serializes reads and commits while the slot is borrowed.
    unsigned length = get16(s+8);
    const uint8_t *events = s+12;
    unsigned notes = 0;
    for (unsigned i = 0; i < length; i += 4) {
        if (get16(events+i)) notes++;
        if (!notes || notes > 32) return 1;
    }
    // No writes until all fallback conditions have passed. Silence extends
    // the previous gap. Total duration is bounded by the slot validator.
    uint8_t *out = copy+4;
    for (unsigned i = 0; i < length; i += 4) {
        unsigned hz = get16(events+i), ms = get16(events+i+2);
        if (hz) {
            set16(out, hz);
            set16(out+2, ms);
            set16(out+4, 0);
            out += 6;
        } else {
            set16(out-2, get16(out-2)+ms);
        }
    }
    copy[2] = (uint8_t)(notes*6);
    return 1;
}

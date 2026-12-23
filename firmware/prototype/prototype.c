// Standalone sound controller for synthetic Cortex-M4 and WebAssembly targets.
// No board addresses, radio, hardware flash drivers or retail image format.
#include <stdint.h>
#include "sound_service.h"

#define SLOT 544u
#define MARKER 540u
#define CAPACITY 512u
#define FRAME 20u
#define CHUNK 16u

// Reuse the validator and generation/record format from ../sound/tone.c.
int score_valid(const uint8_t *, unsigned);
int active_slot(const uint8_t *, const uint8_t *);
int stage_score(const uint8_t *, const uint8_t *, const uint8_t *, unsigned, uint8_t *);
uint32_t event_at(const uint8_t *, unsigned);

enum { BEGIN=1, WRITE, READ, COMMIT, ABORT, PLAY, STOP, STATUS, RING };
enum { OK, MALFORMED, STATE, BOUNDS, CHECKSUM, SCORE, STORAGE };

#if !defined(__wasm__) && !defined(SLIDETAG_PORT)
__attribute__((section(".slots")))
#endif
static uint8_t slots[2][SLOT];

static uint8_t record[SLOT];
#ifndef SLIDETAG_PORT
static uint8_t request[FRAME], response[FRAME], data[CAPACITY];
static unsigned length, received, readback;
static uint32_t expected_crc;
static unsigned playing, index_next, left;
static int selected;
static volatile unsigned hz_out;

static unsigned u16(const uint8_t *p) { return p[0] | ((unsigned)p[1] << 8); }
static void put16(uint8_t *p, unsigned v) { p[0] = v; p[1] = v >> 8; }

#endif

uint32_t sound_payload_crc(const uint8_t *bytes, unsigned size) {
    uint32_t crc = ~0u;
    for (unsigned i=0; i<size; i++) {
        crc ^= bytes[i];
        for (unsigned j=0; j<8; j++)
            crc = (crc >> 1) ^ ((crc & 1) ? 0xedb88320u : 0);
    }
    return ~crc;
}

#ifndef SLIDETAG_PORT
static void discard(void) {
    length = received = readback = expected_crc = 0;
}

// The synthetic output callback records Hz. Zero is always silence.
static void output(unsigned hz) { hz_out = hz; }
static void (*emit)(unsigned);

static void stop(void) {
    playing = index_next = left = 0;
    emit(0);
}

static void next_event(void) {
    // An immutable 660 Hz, 100 ms chirp is available with no valid slot.
    uint32_t note = selected < 0 ? (index_next ? 0 : ((100u << 16) | 660u))
                                 : event_at(slots[selected], index_next);
    if (selected == -2) {
        // Fixed simulation reference only. No retail safety audio is implemented here.
        static const uint32_t pulses[] = {
            (300u << 16) | 3800u, 30u << 16, (300u << 16) | 3800u,
            30u << 16, (300u << 16) | 3800u
        };
        note = index_next < 5 ? pulses[index_next] : 0;
    }
    if (!note) { stop(); return; }
    index_next++;
    left = note >> 16;
    emit(note & 0xffffu);
}

// Clock input, called serially with frame processing. It can consume multiple
// events after a delayed wake, without extending the melody indefinitely.
void advance(uint32_t ms) {
    while (playing && ms >= left) {
        ms -= left;
        next_event();
    }
    if (playing) left -= ms;
}

unsigned frequency(void) { return hz_out; }
unsigned remaining(void) { return left; }
uint8_t *request_ptr(void) { return request; }
uint8_t *response_ptr(void) { return response; }
#endif
#if defined(__wasm__) || defined(SLIDETAG_PORT)
uint8_t *slots_ptr(void) { return (uint8_t *)&slots; }
#endif

#ifndef SLIDETAG_PORT
void boot(void) {
    sound_service_reset();
    emit = output;
    stop();
    selected = -1;
    discard();
    for (unsigned i=0; i<FRAME; i++) request[i] = response[i] = 0;
}

#endif
static int active(void) { return active_slot(slots[0], slots[1]); }

unsigned sound_store_score(const uint8_t *bytes, unsigned size) {
#ifndef SLIDETAG_PORT
    if (playing) return STATE;
#endif
    if (!score_valid(bytes, size)) return SCORE;
    int slot = stage_score(slots[0], slots[1], bytes, size, record);
    if (slot < 0 || slot > 1 || slot == active()) return STORAGE;
#ifdef SLIDETAG_PORT
    // The board implementation must verify the inactive record before success.
    // Never install a candidate in the mirror after a failed persistence call.
    extern int persist_score(unsigned dest, const uint8_t *record);
    if (persist_score((unsigned)slot, record) != 1) return STORAGE;
    for (unsigned i=0; i<SLOT; i++) slots[slot][i] = record[i];
#else
    // Simulated independent erase and program. The volatile reads model actual
    // readback. Neither this memory model nor the marker implies flash atomicity.
    volatile uint8_t *dest = slots[slot];
    for (unsigned i=0; i<SLOT; i++) dest[i] = 0xff;
    for (unsigned i=0; i<MARKER; i++) dest[i] = record[i];
    for (unsigned i=0; i<SLOT; i++)
        if (dest[i] != (i < MARKER ? record[i] : 0xff)) return STORAGE;
    for (unsigned i=MARKER; i<SLOT; i++) dest[i] = record[i];
#endif
    if (active() != slot) return STORAGE;
    return OK;
}

#ifndef SLIDETAG_PORT
static unsigned commit(void) {
    if (!length || received != length || readback != length) return STATE;
    if (sound_payload_crc(data,length) != expected_crc) return CHECKSUM;
    unsigned result = sound_store_score(data,length);
    if (result == OK) discard();
    return result;
}

static unsigned handle(unsigned n, unsigned *reply) {
    if (!n || n > FRAME) return MALFORMED;
    unsigned offset, count;
    switch (request[0]) {
    case RING:
        // Synthetic events supplied by a trusted test harness. A real adapter
        // would classify them inside the platform, never from a remote flag.
        if (n != 2) return MALFORMED;
        selected = -2;
        if (request[1] == 1 || request[1] == 2) {
            int slot = active();
            if (slot >= 0) selected = slot;
        }
        playing = 1;
        index_next = 0;
        next_event();
        return OK;
    case BEGIN:
        if (n != 7) return MALFORMED;
        if (length) return STATE;
        count = u16(request+1);
        if (!count || count > CAPACITY || count % 4) return BOUNDS;
        length = count;
        expected_crc = u16(request+3) | ((uint32_t)u16(request+5) << 16);
        return OK;
    case WRITE:
        if (n < 4 || n > 3+CHUNK) return MALFORMED;
        offset = u16(request+1);
        count = n-3;
        if (!length || offset != received) return STATE;
        if (count > length-received) return BOUNDS;
        for (unsigned i=0; i<count; i++) data[received++] = request[3+i];
        return OK;
    case READ:
        if (n != 4) return MALFORMED;
        offset = u16(request+1);
        count = request[3];
        if (!length || received != length || offset != readback) return STATE;
        if (!count || count > CHUNK || count > length-readback) return BOUNDS;
        for (unsigned i=0; i<count; i++) response[2+i] = data[readback++];
        *reply += count;
        return OK;
    default:
        if (n != 1) return MALFORMED;
        switch (request[0]) {
        case COMMIT: return commit();
        case ABORT: discard(); return OK;
        case PLAY:
            selected = active();
            playing = 1;
            index_next = 0;
            next_event();
            return OK;
        case STOP: stop(); return OK;
        case STATUS:
            response[2] = (uint8_t)active();
            response[3] = playing;
            put16(response+4, length);
            put16(response+6, received);
            put16(response+8, readback);
            *reply = 10;
            return OK;
        default: return MALFORMED;
        }
    }
}

unsigned exchange(unsigned n) {
    unsigned reply = 2;
    for (unsigned i=0; i<FRAME; i++) response[i] = 0;
    response[0] = n && n <= FRAME ? request[0] : 0;
    response[1] = handle(n, &reply);
    return reply;
}

#ifndef __wasm__
// The emulator pauses on BKPT and supplies a request length or elapsed time.
// One mailbox turn never interleaves a flash operation with a timer callback.
volatile unsigned frame_length, elapsed_ms, response_length;
void reset_handler(void) {
    boot();
    frame_length = elapsed_ms = response_length = 0;
    for (;;) {
        __asm__ volatile("bkpt #0" :: "r"(request), "r"(response) : "memory");
        advance(elapsed_ms);
        response_length = frame_length ? exchange(frame_length) : 0;
        frame_length = elapsed_ms = 0;
    }
}
extern unsigned stack_top;
__attribute__((used, section(".vectors")))
const uintptr_t vectors[] = {(uintptr_t)&stack_top, (uintptr_t)reset_handler};
#endif
#endif // !SLIDETAG_PORT

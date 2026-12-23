#include "sound_service.h"

// Only these data operations are shared with the offline controller.
// Its mailbox dispatcher, playback controls and ring origins are inaccessible.
uint32_t sound_payload_crc(const uint8_t *, unsigned);
unsigned sound_store_score(const uint8_t *, unsigned);
int score_valid(const uint8_t *, unsigned);

enum { BEGIN=1, WRITE, READ, COMMIT, ABORT };
enum { OK, MALFORMED, STATE, BOUNDS, CHECKSUM, SCORE };
enum { CAPACITY=512, CHUNK=16 };

static struct {
    uint32_t link;
    unsigned next, done, size, received, verified, pending;
    uint32_t crc;
    uint8_t data[CAPACITY], reply[SOUND_FRAME];
    unsigned reply_len, unread;
} session;

static void clear_bytes(void *p, unsigned n) {
    volatile uint8_t *dst = p;
    for (unsigned i=0; i<n; i++) dst[i] = 0;
}

#ifdef __wasm__
// Emulator staging regions only. A BLE adapter calls the service directly.
static uint8_t input[SOUND_FRAME], output[SOUND_FRAME];
#endif

void sound_service_reset(void) {
    clear_bytes(&session, sizeof session);
#ifdef __wasm__
    clear_bytes(input, sizeof input);
    clear_bytes(output, sizeof output);
#endif
}

__attribute__((used,noinline))
void sound_disconnect(uint32_t id) {
    if (id && id == session.link) sound_service_reset();
}

static int authorized(const struct sound_link *link) {
    if (!link || !link->connection) return 0;
    if (link->encrypted != 1 || link->owner != 1) {
        sound_disconnect(link->connection);
        return 0;
    }
    return !session.link || session.link == link->connection;
}

__attribute__((used,noinline))
unsigned sound_service_read(const struct sound_link *link, uint8_t *out, unsigned cap) {
    if (!authorized(link) || !out) return 0;
    if (!session.link) {
        if (cap < 4) return 0;
        session.link = link->connection;
        session.next = 1;
        session.reply[0]='S'; session.reply[1]='T';
        session.reply[2]='R'; session.reply[3]='1';
        session.reply_len = 4;
    }
    if (cap < session.reply_len) return 0;
    for (unsigned i=0; i<session.reply_len; i++) out[i] = session.reply[i];
    // A READ request alone must not advance the readback cursor. Re-reading
    // the same response is harmless, even after a transport interruption.
    session.verified += session.pending;
    session.pending = session.unread = 0;
    return session.reply_len;
}

static unsigned u16(const uint8_t *p) { return p[0] | ((unsigned)p[1] << 8); }

static unsigned process(const uint8_t *p, unsigned n) {
    unsigned offset, count;
    switch (p[1]) {
    case BEGIN:
        if (n != 8) return MALFORMED;
        if (session.size) return STATE;
        count = u16(p+2);
        if (!count || count > CAPACITY || count%4) return BOUNDS;
        session.size = count;
        session.crc = u16(p+4) | ((uint32_t)u16(p+6) << 16);
        return OK;
    case WRITE:
        if (n < 5 || n > CHUNK+4) return MALFORMED;
        offset = u16(p+2);
        count = n-4;
        if (!session.size || offset != session.received) return STATE;
        if (count > session.size-offset) return BOUNDS;
        for (unsigned i=0; i<count; i++) session.data[session.received++] = p[4+i];
        return OK;
    case READ:
        if (n != 5) return MALFORMED;
        offset = u16(p+2);
        count = p[4];
        if (!session.size || session.received != session.size || offset != session.verified)
            return STATE;
        if (!count || count > CHUNK || count > session.size-offset) return BOUNDS;
        for (unsigned i=0; i<count; i++) session.reply[3+i] = session.data[offset+i];
        session.reply_len += count;
        session.pending = count;
        return OK;
    case COMMIT: {
        if (n != 2) return MALFORMED;
        if (!session.size || session.verified != session.size) return STATE;
        if (sound_payload_crc(session.data,session.size) != session.crc) return CHECKSUM;
        if (!score_valid(session.data,session.size) || !u16(session.data)) return SCORE;
        unsigned notes = 0;
        for (unsigned i=0; i<session.size; i+=4)
            if (u16(session.data+i) && ++notes > 32) return SCORE;
        unsigned result = sound_store_score(session.data, session.size);
        if (result != OK) return result;
        break;
    }
    case ABORT:
        if (n != 2) return MALFORMED;
        break;
    default:
        return MALFORMED;
    }
    clear_bytes(session.data, sizeof session.data);
    session.done = 1;
    return OK;
}

__attribute__((used,noinline))
unsigned sound_service_write(const struct sound_link *link, const uint8_t *in, unsigned n) {
    if (!authorized(link) || !session.link || !in || n<2 || n>SOUND_FRAME ||
        session.done || session.unread) return 1;
    clear_bytes(session.reply, sizeof session.reply);
    session.unread = 1;
    session.reply_len = 3;
    session.reply[0] = in[0];
    session.reply[1] = in[1];
    if (in[0] != session.next) {
        session.reply[2] = STATE;
    } else {
        session.next++;  // wider than the sequence field, so it never wraps to zero
        session.reply[2] = (uint8_t)process(in,n);
    }
    return 0;
}

#ifdef __wasm__
uint8_t *sound_request_ptr(void) { return input; }
uint8_t *sound_response_ptr(void) { return output; }
unsigned sound_read(uint32_t id, uint32_t encrypted, uint32_t owner) {
    const struct sound_link link = {id,encrypted,owner};
    clear_bytes(output, sizeof output);
    return sound_service_read(&link,output,sizeof output);
}
unsigned sound_write(uint32_t id, uint32_t encrypted, uint32_t owner, unsigned n) {
    const struct sound_link link = {id,encrypted,owner};
    return sound_service_write(&link,input,n);
}
#endif

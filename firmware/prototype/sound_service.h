// STR1 is a proposed service on a simulated board. No retail transport.
#ifndef STUDIO_SOUND_SERVICE_H
#define STUDIO_SOUND_SERVICE_H
#include <stdint.h>

#define SOUND_SERVICE_UUID "2c0b97f0-a163-47f7-9ede-50189dc37d63"
#define SOUND_CHARACTERISTIC_UUID "2c0b97f1-a163-47f7-9ede-50189dc37d63"
#define SOUND_FRAME 20u

// Generated afresh by a trusted platform for each operation. Use a nonzero,
// per-connection lifetime ID, not a reusable raw controller handle. Flags are
// 1 only on verified success. Never deserialize this structure from a packet.
struct sound_link {
    uint32_t connection;
    uint32_t encrypted;
    uint32_t owner;
};

// Serialize these callbacks with the storage and player loop. The adapter
// must reject nonzero ATT offsets, prepared writes and Write Without Response.
// read returns the reply byte count, or zero to refuse the ATT read.
// write returns zero for an accepted frame and nonzero to refuse the ATT write.
unsigned sound_service_read(const struct sound_link *, uint8_t *out, unsigned capacity);
unsigned sound_service_write(const struct sound_link *, const uint8_t *in, unsigned length);
void sound_disconnect(uint32_t connection);
void sound_service_reset(void);

#endif

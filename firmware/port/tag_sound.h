#ifndef SLIDETAG_SOUND_PORT_H
#define SLIDETAG_SOUND_PORT_H
#include "storage.h"
#include "../prototype/sound_service.h"

// Supply a persistent table of board operations. Serialize all calls.
// Mount at startup, before registering the service. Never format on failure.
int tag_sound_init(const sound_storage *io);

// The board resolves a fresh, authenticated link context per callback.
// A read returns the response length, or zero for an ATT rejection.
// A write returns zero on acceptance. Reject long and unacknowledged writes.
unsigned tag_sound_read(const struct sound_link *, unsigned offset, uint8_t *out, unsigned capacity);
unsigned tag_sound_write(const struct sound_link *, unsigned offset, unsigned with_response,
                         unsigned prepared, const uint8_t *in, unsigned length);
// On disconnect or authorization loss call sound_disconnect(connection).

// Only the platform may classify the current ring. The default is stock.
// Never infer owner authorization from an active phone link or a BLE frame.
enum ring_origin { UNKNOWN_RING, HUB_RING, FIND_MY_RING, FIXED_RING, SEPARATED_RING };
// Pass 1 for player_idle only with exclusive access to an empty idle player through enqueue.
void tag_sound_filter(enum ring_origin source, unsigned owner_confirmed, unsigned player_idle,
                      unsigned group, uint8_t *temporary_copy, unsigned size);
#endif

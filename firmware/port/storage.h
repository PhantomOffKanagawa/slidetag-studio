#ifndef SLIDETAG_STORAGE_H
#define SLIDETAG_STORAGE_H
#include <stdint.h>

// The board owns all addresses. Each slot must be a separately erasable,
// dedicated reservation, disjoint from firmware, configuration and identity.
// Functions return exactly 1 on success. Reads must bypass stale write caches.
typedef struct {
    int (*read)(unsigned slot, unsigned offset, uint8_t *data, unsigned length);
    int (*erase)(unsigned slot);
    int (*program)(unsigned slot, unsigned offset, const uint8_t *data, unsigned length);
    int (*ready)(void); // Adequate power, no DFU, hardware idle and safe to program.
} sound_storage;
int sound_mount(const sound_storage *io);
int sound_mounted(void);
int persist_score(unsigned dest, const uint8_t *record);
#endif

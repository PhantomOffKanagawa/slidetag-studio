// Board-independent two-slot storage for an integration build. All entry
// points run on one serialized worker. No operations target physical addresses.
#include "storage.h"
#define SLOT 544u
#define BODY 540u
#define CHUNK 32u
static const sound_storage *storage;
extern uint8_t *slots_ptr(void);
extern int active_slot(const uint8_t *a, const uint8_t *b);

static int check(unsigned slot, const uint8_t *expected, unsigned programmed) {
    uint8_t bytes[CHUNK];
    for (unsigned i=0; i<SLOT; i+=CHUNK) {
        if (storage->read(slot,i,bytes,CHUNK)!=1) return 0;
        for (unsigned j=0; j<CHUNK; j++) {
            uint8_t v = i+j < programmed ? expected[i+j] : 0xff;
            if (bytes[j]!=v) return 0;
        }
    }
    return 1;
}
static int unmount(void) {
    storage=0;
    uint8_t *cache=slots_ptr();
    for(unsigned i=0;i<2*SLOT;i++) cache[i]=0;
    return 0;
}

int sound_mounted(void) { return storage!=0; }

int sound_mount(const sound_storage *io) {
    unmount();
    if (!io || !io->read || !io->erase || !io->program || !io->ready) return 0;
    uint8_t *cache=slots_ptr();
    for(unsigned i=0;i<2;i++)
        if(io->read(i,0,cache+i*SLOT,SLOT)!=1) return unmount();
    storage=io;
    return 1;
}

int persist_score(unsigned dest,const uint8_t *record) {
    if(!storage || dest>1 || !record || storage->ready()!=1) return 0;
    const uint8_t *cache=slots_ptr();
    int previous=active_slot(cache,cache+SLOT);
    if (dest!=(unsigned)(previous==0) || active_slot(record,record)<0) return 0;
    // Reject stale or unreadable storage before erasing either reservation.
    if (!check(0,cache,SLOT) || !check(1,cache+SLOT,SLOT)) return unmount();
    if (previous>=0 && active_slot(cache+previous*SLOT,record)!=1) return 0;
    if (storage->ready()!=1 || storage->erase(dest)!=1 || !check(dest,record,0)) return unmount();

    for(unsigned i=0;i<BODY;i+=CHUNK) {
        unsigned n=BODY-i<CHUNK?BODY-i:CHUNK;
        if(storage->ready()!=1 || storage->program(dest,i,record+i,n)!=1) return unmount();
    }
    if(!check(dest,record,BODY) || storage->ready()!=1) return unmount();
    // A port must support four-byte programming independently of the body.
    if(storage->program(dest,BODY,record+BODY,SLOT-BODY)!=1 ||
       !check(dest,record,SLOT) || !check(1-dest,cache+(1-dest)*SLOT,SLOT)) return unmount();
    return 1;
}

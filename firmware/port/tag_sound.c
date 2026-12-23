#include "tag_sound.h"
#include "../prototype/r30_ring.h"

extern uint8_t *slots_ptr(void);

int tag_sound_init(const sound_storage *io) {
    sound_service_reset();
    return sound_mount(io);
}
unsigned tag_sound_read(const struct sound_link *link, unsigned offset, uint8_t *out, unsigned capacity) {
    if (offset || !sound_mounted()) return 0;
    return sound_service_read(link,out,capacity);
}
unsigned tag_sound_write(const struct sound_link *link, unsigned offset, unsigned with_response,
                         unsigned prepared, const uint8_t *in, unsigned length) {
    if (offset || with_response!=1 || prepared || !sound_mounted()) return 1;
    return sound_service_write(link,in,length);
}
void tag_sound_filter(enum ring_origin source, unsigned owner_confirmed, unsigned player_idle,
                      unsigned group, uint8_t *temporary_copy, unsigned size) {
    if (!sound_mounted()) return;
    const struct ring_context event = {source,owner_confirmed,slots_ptr(),slots_ptr()+544,player_idle};
    r30_after_read(group,temporary_copy,size,&event);
}

// Emulated target with a test-only storage region. No hardware addresses.
#include "tag_sound.h"
static uint8_t flash[2][4096] __attribute__((section(".slots")));
static int read_slot(unsigned slot,unsigned offset,uint8_t *out,unsigned n) {
    if(slot>1 || offset>544 || n>544-offset) return 0;
    for(unsigned i=0;i<n;i++) out[i]=flash[slot][offset+i];
    return 1;
}
static int erase_slot(unsigned slot) {
    if(slot>1) return 0;
    for(unsigned i=0;i<4096;i++) flash[slot][i]=255;
    return 1;
}
static int program(unsigned slot,unsigned offset,const uint8_t *data,unsigned n) {
    if(slot>1 || offset>544 || n>544-offset || ((offset|n)&3)) return 0;
    for(unsigned i=0;i<n;i++) flash[slot][offset+i]&=data[i];
    return 1;
}
static int ready(void) { return 1; }
static const sound_storage io={read_slot,erase_slot,program,ready};
volatile unsigned operation, size, result, source, owner, mounted;
struct sound_link link;
uint8_t payload[196];
void reset_handler(void) {
    mounted=tag_sound_init(&io);
    for(;;){
        __asm__ volatile("bkpt #0" ::: "memory");
        switch(operation){
            case 1: result=tag_sound_read(&link,0,payload,20); break;
            case 2: result=tag_sound_write(&link,0,1,0,payload,size); break;
            case 3: sound_disconnect(link.connection); break;
            case 4: tag_sound_filter(source,owner,1,0x88,payload,196); break;
        }
    }
}
extern unsigned stack_top;
__attribute__((used,section(".vectors")))
const uintptr_t vectors[]={(uintptr_t)&stack_top,(uintptr_t)reset_handler};

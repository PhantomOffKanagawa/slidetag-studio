// Portable sound module. The caller supplies two independently erasable slots.
// No radio, address map, bootloader, pairing state or physical flash driver.
#include <stdint.h>

#define SLOT 544
#define MAX_EVENTS 128
#define COMMIT 540
#define CRC 536

static uint32_t read32(const uint8_t *p) {
    return p[0] | ((uint32_t)p[1]<<8) | ((uint32_t)p[2]<<16) | ((uint32_t)p[3]<<24);
}

static void put32(uint8_t *p, uint32_t value) {
    for (int i=0; i<4; i++) p[i]=(uint8_t)(value>>(8*i));
}

static uint32_t crc32(const uint8_t *p, unsigned len) {
    uint32_t c=~0u;
    while (len--) {
        c ^= *p++;
        for (int i=0; i<8; i++) c=(c>>1)^((c&1)?0xedb88320u:0);
    }
    return ~c;
}

// One event is a little-endian pair of 16-bit values. Frequency 0 is a rest.
int score_valid(const uint8_t *data, unsigned len) {
    if (!len || len%4 || len>MAX_EVENTS*4) return 0;
    unsigned duration=0, audible=0;
    for (unsigned i=0; i<len; i+=4) {
        uint32_t note=read32(data+i);
        unsigned hz=note&65535, ms=note>>16;
        if ((hz && (hz<200 || hz>4000)) || ms<10 || ms>1000) return 0;
        if (hz) audible=1;
        duration+=ms;
    }
    return audible && duration<=16000;
}

static int valid(const uint8_t *s) {
    return read32(s+COMMIT)==0x214b4f53u && read32(s)==0x314e5453u &&
        crc32(s,CRC)==read32(s+CRC) && score_valid(s+12,read32(s+8));
}

// Returns -1 for the immutable default, otherwise the selected slot number.
int active_slot(const uint8_t *a, const uint8_t *b) {
    if (!valid(a)) return valid(b)?1:-1;
    if (!valid(b)) return 0;
    uint32_t diff=read32(b+4)-read32(a+4);
    return diff && diff<0x80000000u ? 1 : 0;
}

// Stage into a separate RAM buffer. The board must validate the body after
// writing to the inactive slot and program the final marker in a separate step.
int stage_score(const uint8_t *a, const uint8_t *b, const uint8_t *data, unsigned len, uint8_t *out) {
    if (!score_valid(data,len)) return -1;
    int old=active_slot(a,b);
    uint32_t generation=old<0?1:read32((old?b:a)+4)+1;
    for (int i=0; i<SLOT; i++) out[i]=255;
    put32(out,0x314e5453u);
    put32(out+4,generation);
    put32(out+8,len);
    for (unsigned i=0;i<len;i++) out[12+i]=data[i];
    put32(out+CRC,crc32(out,CRC));
    put32(out+COMMIT,0x214b4f53u);
    return old==0?1:0;
}

#ifdef __wasm__
static uint8_t ram[4*SLOT];
uint8_t *workspace(void) { return ram; }
#endif

// The caller schedules each event on a timer. Zero ends playback.
uint32_t event_at(const uint8_t *slot, unsigned index) {
    if (!valid(slot) || index>=read32(slot+8)/4) return 0;
    return read32(slot+12+4*index);
}

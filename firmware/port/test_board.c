// Test harness only. Two independently erased 4 KiB arrays, no physical I/O.
#include <assert.h>
#include <string.h>
#include <stdio.h>
#include "tag_sound.h"

static uint8_t flash[2][4096];
static int erased, programmed, reads, fail_read, slotsafe=1, cut=-1, erase_cut=-1, power_cut=-1;
static int read_slot(unsigned slot,unsigned off,uint8_t *out,unsigned n) {
    assert(slot<2 && off+n<=544);
    if (++reads==fail_read) return 0;
    memcpy(out,flash[slot]+off,n);
    return 1;
}
static int erase_slot(unsigned slot) {
    assert(slot<2);
    erased++;
    for(unsigned i=0;i<4096;i++) {
        if ((int)i==erase_cut) return 0;
        flash[slot][i]=255;
    }
    return 1;
}
static int program(unsigned slot,unsigned off,const uint8_t *data,unsigned n) {
    assert(slot<2 && off+n<=544 && off%4==0 && n%4==0);
    assert(off+n<=540 || (off==540 && n==4));
    for (unsigned i=0;i<n;i++) {
        if (programmed==cut) return 0;
        assert(flash[slot][off+i]==255);
        flash[slot][off+i]&=data[i];
        programmed++;
    }
    return 1;
}
static int ready(void) { return slotsafe && (power_cut<0 || programmed<power_cut); }
static const sound_storage backend={read_slot,erase_slot,program,ready};
int test_boot(void) {
    programmed=reads=erased=0;
    return tag_sound_init(&backend);
}
int test_init(void) {
    memset(flash,255,sizeof flash);
    return test_boot();
}
int test_filter(unsigned source,unsigned owner,uint8_t *out) {
    uint8_t stock[196]={30,0,18,60,216,14,44,1,30,0,216,14,44,1,30,0,216,14,44,1,16,4};
    tag_sound_filter(source,owner,1,0x88,stock,sizeof stock);
    memcpy(out,stock+4,stock[2]);
    return stock[2];
}

#ifdef TEST_STORAGE
extern unsigned sound_store_score(const uint8_t *,unsigned);
static int put(unsigned hz) {
    uint8_t b[4]={hz&255,hz>>8,100,0};
    return sound_store_score(b,4)==0;
}
static unsigned pitch(unsigned source,unsigned owner) {
    uint8_t out[192];
    test_filter(source,owner,out);
    return out[0]+256*out[1];
}
int main(void) {
    assert(test_init());
    assert(pitch(HUB_RING,1)==3800);
    struct sound_link owner = {1,1,1};
    uint8_t buf[20], abort_frame[]={1,5};
    assert(!tag_sound_read(&owner,1,buf,sizeof buf));
    assert(tag_sound_read(&owner,0,buf,sizeof buf)==4 && !memcmp(buf,"STR1",4));
    assert(tag_sound_write(&owner,1,1,0,abort_frame,2)!=0);
    assert(tag_sound_write(&owner,0,0,0,abort_frame,2)!=0);
    assert(tag_sound_write(&owner,0,1,1,abort_frame,2)!=0);
    assert(tag_sound_write(&owner,0,1,0,abort_frame,2)==0);
    sound_disconnect(owner.connection);
    assert(!erased && !programmed);
    assert(put(440) && put(880));
    for(unsigned idle=0;idle<=2;idle++) {
        uint8_t record[196]={30,0,18,60,216,14};
        tag_sound_filter(HUB_RING,1,idle,0x88,record,sizeof record);
        assert(record[4]+256u*record[5]==(idle==1 ? 880u : 3800u));
    }
    uint8_t baseline[2][4096];
    memcpy(baseline,flash,sizeof flash);
    for(int i=0;i<=544;i++) {
        memcpy(flash,baseline,sizeof flash);
        assert(test_boot());
        cut=i;
        assert(put(660)==(i==544));
        assert(!memcmp(flash[1],baseline[1],4096));
        cut=-1;
        assert(test_boot());
        assert(pitch(HUB_RING,1)==(i==544?660u:880u));
        assert(pitch(FIND_MY_RING,0)==3800);
        assert(pitch(FIXED_RING,1)==3800);
        assert(pitch(SEPARATED_RING,1)==3800);
    }
    for(int i=0;i<4096;i++) {
        memcpy(flash,baseline,sizeof flash);
        assert(test_boot());
        erase_cut=i;
        assert(!put(660) && !programmed);
        erase_cut=-1;
        assert(test_boot() && pitch(FIND_MY_RING,1)==880);
    }
    for(int i=0;i<544;i+=4) {
        memcpy(flash,baseline,sizeof flash);
        assert(test_boot());
        power_cut=i;
        assert(!put(660));
        power_cut=-1;
        assert(test_boot() && pitch(HUB_RING,1)==880);
    }
    // Fail each read including the final verification after an actual commit.
    for(int i=1;i<=104;i++){
        memcpy(flash,baseline,sizeof flash);
        fail_read=i;
        if(test_boot()) assert(!put(660));
        assert(!sound_mounted() && pitch(HUB_RING,1)==3800);
        fail_read=0;
        assert(test_boot());
        assert(pitch(HUB_RING,1)==(i<=70?880u:660u));
    }
    assert(test_boot());
    slotsafe=0;
    assert(!put(660) && !erased);
    slotsafe=1;
    flash[0][5]^=1;
    assert(!put(660) && !erased && !sound_mounted());
    assert(!tag_sound_init(NULL));
    assert(pitch(HUB_RING,1)==3800);
    puts("Storage passed 4096 interrupted erases, 545 programming boundaries, 136 power checks and 104 read failures.");
}
#endif

"""Drive the synthetic Cortex-M4 mailbox. No physical device access."""
import sys
from struct import pack, unpack
from zlib import crc32
from elftools.elf.elffile import ELFFile
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS, UC_HOOK_INTR, UC_HOOK_MEM_WRITE
from unicorn.arm_const import UC_ARM_REG_SP, UC_ARM_REG_PC, UC_CPU_ARM_CORTEX_M4


class Machine:
    def __init__(self, path, *, storage_size=4096):
        cpu = self.cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
        cpu.ctl_set_cpu_model(UC_CPU_ARM_CORTEX_M4)
        cpu.mem_map(0x10000, 65536)
        cpu.mem_map(0x100000, 32768)
        cpu.mem_map(0x200000, storage_size)
        with open(path, 'rb') as file:
            elf = ELFFile(file)
            self.addr = {sym.name: sym['st_value'] for sym in elf.get_section_by_name('.symtab').iter_symbols()}
            for section in elf.iter_sections():
                if section['sh_flags'] & 2 and section['sh_type'] == 'SHT_PROGBITS':
                    cpu.mem_write(section['sh_addr'], section.data())
        cpu.mem_write(0x200000, b'\xff' * storage_size)
        cpu.hook_add(UC_HOOK_INTR, self.pause)
        self.reset()

    def pause(self, cpu, interrupt, _):
        assert interrupt == 7  # ARM breakpoint
        self.resume = cpu.reg_read(UC_ARM_REG_PC) + 2
        cpu.emu_stop()

    def run(self, pc):
        self.resume = None
        self.cpu.emu_start(pc | 1, 0, count=3_000_000)
        assert self.resume is not None, "Mailbox deadline exceeded"

    def reset(self):
        sp, pc = unpack('<II', self.cpu.mem_read(0x10000, 8))
        self.cpu.mem_write(0x100000, bytes(32768))
        self.cpu.reg_write(UC_ARM_REG_SP, sp)
        self.run(pc)

    def value(self, name):
        return unpack('<I', self.cpu.mem_read(self.addr[name], 4))[0]

    def frame(self, raw=b'', ms=0, status=0):
        self.cpu.mem_write(self.addr['request'], raw[:20])
        self.cpu.mem_write(self.addr['frame_length'], pack('<I', len(raw)))
        self.cpu.mem_write(self.addr['elapsed_ms'], pack('<I', ms))
        self.run(self.resume)
        size = self.value('response_length')
        if raw:
            assert 2 <= size <= 20
            reply = bytes(self.cpu.mem_read(self.addr['response'], size))
            assert reply[:2] == bytes([raw[0] if len(raw) <= 20 else 0, status]), reply
            return reply[2:]
        assert size == 0

    def stage(self, score, crc=None):
        self.frame(pack('<BHI', 1, len(score), crc32(score) if crc is None else crc))
        for i in range(0, len(score), 16):
            self.frame(pack('<BH', 2, i) + score[i:i+16])
        for i in range(0, len(score), 16):
            piece = score[i:i+16]
            assert self.frame(pack('<BHB', 3, i, len(piece))) == piece

    def play(self, event=b'\x06'):
        self.frame(event)
        events = []
        while self.value('left'):
            duration = self.value('left')
            events.append((self.value('hz_out'), duration))
            self.frame(ms=duration)
        assert self.value('hz_out') == 0
        return events


def exercise(path):
    m = Machine(path)
    assert m.play() == [(660, 100)]
    reference = [(3800,300), (0,30), (3800,300), (0,30), (3800,300)]
    assert m.play(bytes([9,1])) == reference
    m.frame(bytes(21), status=1)
    m.frame(b'\x01', status=1)
    m.frame(pack('<BHI', 1, 516, 0), status=3)
    m.frame(b'\x04', status=2)
    first = pack('<HH', 440, 125)
    m.frame(pack('<BHI', 1, len(first), crc32(first)))
    m.frame(b'\x02\x01\x00X', status=2)
    m.frame(b'\x02\0\0'+first+b'x', status=3)
    m.frame(b'\x02\0\0'+first)
    m.frame(b'\x04', status=2)
    m.frame(b'\x03\0\0\x05', status=3)
    m.frame(b'\x05')
    m.stage(first, crc=0)
    m.frame(b'\x04', status=4)
    m.frame(b'\x05')
    m.stage(bytes(4))
    m.frame(b'\x04', status=5)
    m.reset()
    m.stage(first)
    m.frame(b'\x04')
    assert m.frame(b'\x08') == bytes(8)
    for source in [1, 2]:
        assert m.play(bytes([9, source])) == [(440,125)]
    for source in [0, 3, 255]:
        assert m.play(bytes([9, source])) == reference
    notes = [(523, 80), (0, 25), (784, 85), (988, 100), (1175, 240)]
    second = b''.join(pack('<HH', *note) for note in notes)
    m.stage(second)
    m.frame(b'\x06')
    m.frame(b'\x04', status=2)
    m.frame(b'\x07')
    assert m.value('hz_out') == 0
    # Corrupt a staged body byte just before readback. The marker must stay blank.
    dest = m.addr['slots'] + 544
    def damage(cpu, *_):
        cpu.mem_write(dest, b'\0')
    hook = m.cpu.hook_add(UC_HOOK_MEM_WRITE, damage, begin=dest+539, end=dest+539)
    m.frame(b'\x04', status=6)
    m.cpu.hook_del(hook)
    assert m.cpu.mem_read(dest+540, 4) == b'\xff'*4
    m.reset()
    assert m.play() == [(440, 125)]
    m.stage(second)
    m.frame(b'\x04')
    m.reset()
    assert m.play() == notes
    m.frame(b'\x06')
    m.frame(ms=81)
    assert (m.value('hz_out'),m.value('left')) == (0,24)
    m.frame(ms=0xffffffff)
    assert m.value('hz_out') == 0
    # Replay all 545 programming boundaries with the previous record intact.
    body = bytes(m.cpu.mem_read(dest,544))
    for cut in range(545):
        m.cpu.mem_write(dest, body[:cut] + b'\xff'*(544-cut))
        m.reset()
        assert m.frame(b'\x08')[0] == int(cut == 544), cut
    m.stage(pack('<HH', 880, 125)*128)
    m.frame(b'\x04')
    assert m.frame(b'\x08')[0] == 0
    m.stage(pack('<HH', 880, 126)*128)
    m.frame(b'\x04', status=5)
    print('Cortex-M4 passed frame, playback, corruption and 545 commit-boundary checks.')


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[2] == '--test':
        exercise(sys.argv[1])
    else:
        target = Machine(sys.argv[1])
        score = open(sys.argv[2], 'rb').read(513) if len(sys.argv) > 2 else bytes.fromhex(
            '0b025000 00001900 10035500 dc036400 9704f000')
        if not 4 <= len(score) <= 512 or len(score) % 4:
            sys.exit('Expected 1 to 128 four-byte events')
        target.stage(score)
        target.frame(b'\x04')
        for hz, ms in target.play():
            print(f'{hz:4} Hz  {ms:4} ms')

"""Call STR1 as a synthetic trusted platform in the Cortex-M4 emulator."""
import sys
from struct import pack
from zlib import crc32

from unicorn.arm_const import UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_SP
from emulate import Machine

m = Machine(sys.argv[1])
cpu = m.cpu
ctx, packet, out, stop = 0x103000, 0x103100, 0x103200, 0x103300


def call(function, *args):
    saved = cpu.context_save()
    try:
        for reg, value in zip((UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2), args):
            cpu.reg_write(reg, value)
        cpu.reg_write(UC_ARM_REG_SP, 0x106000)
        cpu.reg_write(UC_ARM_REG_LR, stop | 1)
        cpu.emu_start(m.addr[function] | 1, stop, count=1_000_000)
        assert cpu.reg_read(UC_ARM_REG_PC) == stop
        return cpu.reg_read(UC_ARM_REG_R0)
    finally:
        cpu.context_restore(saved)


def link(identity=1, encrypted=1, owner=1):
    cpu.mem_write(ctx, pack('<III', identity, encrypted, owner))


def read(capacity=20):
    size = call('sound_service_read', ctx, out, capacity)
    return bytes(cpu.mem_read(out, size))


def write(frame):
    cpu.mem_write(packet, frame)
    return call('sound_service_write', ctx, packet, len(frame))


assert call('sound_service_read', 0, out, 20) == 0
link(owner=0)
assert not read()
link()
assert not read(3)
assert read() == b'STR1'
assert write(bytes([1, 9, 1])) == 0
assert read() == bytes([1, 9, 1])
assert m.value('hz_out') == 0
score = pack('<HHHHHH', 440, 100, 0, 50, 880, 100)
assert write(pack('<BBHI', 2, 1, len(score), crc32(score))) == 0
assert read() == bytes([2, 1, 0])
link(identity=2)
assert not read()
assert write(bytes([3, 5])) != 0
call('sound_disconnect', 2)
link()
assert write(bytes([3, 2, 0, 0])+score) == 0
assert read() == bytes([3, 2, 0])
assert write(bytes([4, 3, 0, 0, len(score)])) == 0
assert not read(3)
assert write(bytes([5, 4])) != 0
assert read() == bytes([4, 3, 0])+score
assert write(bytes([5, 4])) == 0
assert read() == bytes([5, 4, 0])
call('sound_disconnect', 1)
m.reset()
assert m.play(bytes([9, 1])) == [(440, 100), (0, 50), (880, 100)]
assert m.play(bytes([9, 3]))[0] == (3800, 300)
print('STR1 Cortex-M4 owner transfer, reset playback and control isolation passed.')

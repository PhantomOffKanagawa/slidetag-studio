"""Run our standalone Thumb functions in synthetic memory. No device I/O."""

import sys
from struct import pack
from zlib import crc32

from elftools.elf.elffile import ELFFile
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS
from unicorn.arm_const import (
    UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3,
    UC_ARM_REG_SP, UC_ARM_REG_LR, UC_CPU_ARM_CORTEX_M4,
)

cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
cpu.ctl_set_cpu_model(UC_CPU_ARM_CORTEX_M4)
with open(sys.argv[1], 'rb') as stream:
    elf = ELFFile(stream)
    symbols = {s.name: s['st_value'] for s in elf.get_section_by_name('.symtab').iter_symbols()}
    code = elf.get_section_by_name('.text')
    start = code['sh_addr']
    cpu.mem_map(start & ~4095, 8192)
    cpu.mem_write(start, code.data())

a, b, data, out, stack, stop = [0x100000 + i * 4096 for i in range(6)]
cpu.mem_map(a, 6 * 4096)


def call(name, *args):
    for reg, value in zip([UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3], args):
        cpu.reg_write(reg, value)
    if len(args) == 5:
        cpu.mem_write(stack, pack('<I', args[4]))
    cpu.reg_write(UC_ARM_REG_SP, stack)
    cpu.reg_write(UC_ARM_REG_LR, stop | 1)
    cpu.emu_start(symbols[name], stop, count=500000)
    assert cpu.reg_read(UC_ARM_REG_SP) == stack
    return cpu.reg_read(UC_ARM_REG_R0)


def stage(hz, expected):
    cpu.mem_write(data, pack('<HH', hz, 125))
    assert call('stage_score', a, b, data, 4, out) == expected
    record = bytes(cpu.mem_read(out, 544))
    assert pack('<I', crc32(record[:536])) == record[536:540]
    return record


blank = b'\xff' * 544
cpu.mem_write(a, blank)
cpu.mem_write(b, blank)
assert call('active_slot', a, b) == 0xffffffff
cpu.mem_write(a, stage(440, 0))
replacement = stage(880, 1)
for cut in range(545):
    cpu.mem_write(b, replacement[:cut] + blank[cut:])
    assert call('active_slot', a, b) == int(cut == 544), cut
for slot, hz in [(a, 440), (b, 880)]:
    assert call('event_at', slot, 0) == (125 << 16) | hz
    assert call('event_at', slot, 1) == 0
print('Cortex-M4 emulation passed 545 save boundaries, CRC and event playback checks.')

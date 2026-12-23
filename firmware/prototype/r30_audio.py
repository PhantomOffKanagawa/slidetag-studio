"""Offline test of the stock R30 locator path. No device or firmware output."""
import hashlib
import json
import sys
from pathlib import Path
from struct import pack, iter_unpack
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS, UC_HOOK_CODE, UC_PROT_READ, UC_PROT_EXEC
from unicorn.arm_const import (
    UC_CPU_ARM_CORTEX_M4, UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2,
    UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_SP,
)

R30 = '947e679d4e7b4fd534a8217b14e86c7b5e34a9df01b04bcc5243822df02211bc'
BASE = 0x403000
RAM = 0x20000000


def tones(events):
    """Fold rests into the preceding gap. Reject anything we cannot represent."""
    if not 1 <= len(events) <= 128:
        raise ValueError('Invalid event count.')
    result = []
    total = 0
    for hz, ms in events:
        if type(hz) is not int or type(ms) is not int or not 10 <= ms <= 1000:
            raise ValueError('Invalid note or duration.')
        if hz == 0 and result:
            result[-1][2] += ms
        elif 200 <= hz <= 4000:
            result.append([hz, ms, 0])
        else:
            raise ValueError('Unsupported pitch or initial rest.')
        total += ms
    if total > 16000 or len(result) > 32:
        raise ValueError('Score exceeds 16 seconds or 32 raw notes.')
    return [tuple(t) for t in result]


def run(image, requested=None):
    if hashlib.sha256(image).hexdigest() != R30:
        raise ValueError('This harness supports the exact R30 reference BIN only.')
    # Synthetic nonvolatile storage. The loaded application stays read-only.
    record = image[0x320:0x3e4]
    if requested is not None:
        data = b''.join(pack('<HHH', *t) for t in tones(requested))
        record = (record[:2] + bytes([len(data)]) + record[3:4] + data).ljust(196, b'\xff')
    cpu = Uc(UC_ARCH_ARM, UC_MODE_MCLASS | UC_MODE_THUMB)
    cpu.ctl_set_cpu_model(UC_CPU_ARM_CORTEX_M4)
    size = (len(image)+4095) & ~4095
    cpu.mem_map(BASE, size)
    cpu.mem_write(BASE, image)
    cpu.mem_protect(BASE, size, UC_PROT_READ | UC_PROT_EXEC)
    cpu.mem_map(RAM, 0x14000)
    cpu.reg_write(UC_ARM_REG_SP, RAM+0x13000)
    cpu.reg_write(UC_ARM_REG_R0, 30)
    cpu.reg_write(UC_ARM_REG_R1, 12000)
    cpu.reg_write(UC_ARM_REG_R2, 0)
    heap = RAM+0x8000
    seen = []

    def external(machine, address, size, user):
        nonlocal heap
        off = address-BASE
        arg = machine.reg_read(UC_ARM_REG_R0)
        if off == 0x36b5a:  # synthetic heap
            if not 1 <= arg <= 384 or heap >= RAM+0x9000:
                raise ValueError('Unexpected allocation')
            machine.reg_write(UC_ARM_REG_R0, heap)
            heap += (arg+7) & ~7
        elif off == 0x255b0:  # simulated record lookup
            if arg != 0x88 or machine.reg_read(UC_ARM_REG_R2) != len(record):
                raise ValueError('Wrong sound group or size')
            machine.mem_write(machine.reg_read(UC_ARM_REG_R1), record)
            machine.reg_write(UC_ARM_REG_R0, 1)
            seen.append('read')
        elif off == 0x24c3c:  # capture the actual arguments before hardware playback
            count = machine.reg_read(UC_ARM_REG_R1)
            if count > 32 or seen != ['read']:
                raise ValueError('Unexpected playback path')
            seen.append(list(iter_unpack('<HHH', machine.mem_read(arg, count*6))))
            machine.emu_stop()
            return
        else:  # deallocation and peripheral setup (return values unused)
            machine.reg_write(UC_ARM_REG_R0, 0)
        machine.reg_write(UC_ARM_REG_PC, machine.reg_read(UC_ARM_REG_LR))

    for addr in (0x36b5a, 0x255b0, 0x4426, 0x2cf0c, 0x6b68, 0x24d58, 0x24c3c):
        cpu.hook_add(UC_HOOK_CODE, external, begin=BASE+addr, end=BASE+addr)
    cpu.emu_start(BASE+0x25c79, BASE+len(image), count=100000)
    if len(seen) != 2:
        raise RuntimeError('Did not reach the playback interface.')
    return seen[1]


if __name__ == '__main__':
    from emulate import Machine
    if len(sys.argv) < 3:
        sys.exit('Usage: check-r30.sh firmware.bin [score.json ...]')
    unit = Machine(sys.argv[1])
    image = Path(sys.argv[2]).read_bytes()

    def exercise(events):
        expected = tones(events)
        unit.stage(b''.join(pack('<HH', *event) for event in events))
        unit.frame(bytes([4]))
        unit.reset()
        for source in (1, 2):
            playback = unit.play(bytes([9, source]))
            assert playback == [tuple(event) for event in events]
            assert run(image, playback) == expected
        assert unit.play(bytes([9, 0])) == [(3800,300), (0,30), (3800,300), (0,30), (3800,300)]
        assert run(image) == original
        return expected

    original = [(3800, 300, 30), (3800, 300, 30), (3800, 300, 1040)]
    assert run(image) == original
    for events in ([[523, 80], [0, 25], [784, 85]], [[880, 500]]*32):
        exercise(events)
    for events in ([[440, 20]]*33, [[0, 20]], [[440, 1000]]*17):
        try:
            tones(events)
        except ValueError:
            continue
        raise AssertionError('Unsupported score accepted.')
    print('Stock pulses, custom chime, 32-note limit and invalid input checks passed.')
    for name in sys.argv[3:]:
        score = json.loads(Path(name).read_text())
        if score.get('format') != 'tone-v1':
            raise ValueError('Expected an exported Sound Lab score.')
        output = exercise(score['events'])
        assert output == tones(score['events'])
        print(name, len(output), 'notes,', sum(t+g for _,t,g in output), 'ms')

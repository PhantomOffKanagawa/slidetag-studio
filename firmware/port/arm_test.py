"""Execute the linked port with a simulated board and optional retail audio code."""
import json
import sys
from ctypes import memmove
from pathlib import Path
from struct import pack
from zlib import crc32

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'prototype'))
from emulate import Machine
from r30_audio import run, tones


class Board(Machine):
    def __init__(self, path):
        super().__init__(path, storage_size=8192)
        assert self.addr['flash'] == 0x200000

    def test_init(self):
        return self.value('mounted')

    def test_boot(self):
        self.reset()
        return self.test_init()

    def invoke(self, op, link=(1, 1, 1), data=b'', **fields):
        assert len(data) <= 196
        self.cpu.mem_write(self.addr['link'], pack('<III', *link))
        self.cpu.mem_write(self.addr['payload'], data)
        for key, value in dict(operation=op, size=len(data), **fields).items():
            self.cpu.mem_write(self.addr[key], pack('<I', value))
        self.run(self.resume)
        return self.value('result')

    def payload(self, n):
        assert n <= 196
        return bytes(self.cpu.mem_read(self.addr['payload'], n))

    def tag_sound_read(self, link, offset, out, capacity):
        assert offset == 0 and capacity == 20
        n = self.invoke(1, link)
        assert n <= capacity
        memmove(out, self.payload(n), n)
        return n

    def tag_sound_write(self, link, offset, ack, prepared, data, n):
        assert (offset, ack, prepared, n) == (0, 1, 0, len(data))
        return self.invoke(2, link, data)

    def sound_disconnect(self, identity):
        self.invoke(3, (identity, 0, 0))

    def test_filter(self, source, owner, out):
        stock = bytes([30, 0, 18, 60]) + b''.join(pack('<HHH', *t) for t in ORIGINAL)
        self.invoke(4, data=stock.ljust(196, b'\0'), source=source, owner=owner)
        record = self.payload(196)
        assert record[2] <= 192
        memmove(out, record[4:], record[2])
        return record[2]

    def upload(self, events):
        assert self.invoke(1, (1, 1, 0)) == self.invoke(1, (1, 0, 1)) == 0
        assert self.invoke(1) == 4 and self.payload(4) == b'STR1'
        sequence = 0

        def exchange(request, expected=b''):
            nonlocal sequence
            sequence += 1
            frame = bytes([sequence]) + request
            assert self.invoke(2, data=frame) == 0
            response = frame[:2] + b'\0' + expected
            assert self.invoke(1) == len(response) and self.payload(len(response)) == response

        score = b''.join(pack('<HH', *event) for event in events)
        exchange(pack('<BHI', 1, len(score), crc32(score)))
        for i in range(0, len(score), 16):
            exchange(pack('<BH', 2, i) + score[i:i+16])
        for i in range(0, len(score), 16):
            chunk = score[i:i+16]
            exchange(pack('<BHB', 3, i, len(chunk)), chunk)
        exchange(b'\x04')
        self.sound_disconnect(1)
        assert self.test_boot() == 1


ORIGINAL = [(3800, 300, 30), (3800, 300, 30), (3800, 300, 1040)]

if __name__ == '__main__':
    board = Board(sys.argv[1])
    assert board.test_init() == 1
    image = Path(sys.argv[2]).read_bytes() if len(sys.argv) > 2 else None
    scores = [[[523, 80], [0, 25], [784, 85]], [[880, 500]] * 32]
    scores.append(([[440, 10]] + [[0, 10]] * 3) * 32)
    for name in sys.argv[3:]:
        score = json.loads(Path(name).read_text())
        assert score['format'] == 'tone-v1'
        scores.append(score['events'])
    from ctypes import create_string_buffer
    target = create_string_buffer(192)
    for events in scores:
        board.upload(events)
        for source in range(5):
            for owner in range(3):
                expected = tones(events) if source in (1, 2) and owner == 1 else ORIGINAL
                n = board.test_filter(source, owner, target)
                assert target.raw[:n] == b''.join(pack('<HHH', *t) for t in expected)
                if image is not None and source:
                    assert run(image, board, source, owner=owner) == expected
            if image is not None and source:
                assert run(image, board, source, owner=1, idle=0) == ORIGINAL
                assert run(image, board, source, owner=1, damage=True) == ORIGINAL
    print(f'ARM port passed {len(scores)} uploads, resets and ring checks. Retail audio exercised: {image is not None}')

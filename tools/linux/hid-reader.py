#!/usr/bin/env python3
"""Read-only Linux game-controller reader (evdev), the counterpart of tools/HidReader.cs.

Prints one JSON line per change, in the same format, and ends when stdin closes. Opens /dev/input/event* for reading only
and never grabs a device, so the game keeps getting every press. Uses only Python's standard library.

Buttons are numbered like the game's (HID button usage N = buttonN). The kernel maps usages 1-16 to BTN_JOYSTICK (or
BTN_GAMEPAD, BTN_MISC) and 17-80 to BTN_TRIGGER_HAPPY; it has no codes for more than 80 buttons.
"""
import fcntl
import glob
import json
import os
import select
import struct
import sys

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
SYN_DROPPED, KEY_MAX, HAT_X, HAT_Y = 3, 0x2ff, 0x10, 0x11
EVENT = struct.Struct('llHHi')
RANGES = ((0x120, 0x12f, 1), (0x130, 0x13f, 1), (0x100, 0x10f, 1), (0x2c0, 0x2ff, 17))
HAT = {(0, -1): 0, (1, -1): 1, (1, 0): 2, (1, 1): 3, (0, 1): 4, (-1, 1): 5, (-1, 0): 6, (-1, -1): 7}


def emit(value):
    sys.stdout.write(json.dumps(value, separators=(',', ':')) + '\n')
    sys.stdout.flush()


def button_of(code):
    for low, high, first in RANGES:
        if low <= code <= high:
            return code - low + first
    return None


def bits(data):
    return {i * 8 + b for i, byte in enumerate(data) for b in range(8) if byte >> b & 1}


def is_controller(keys):
    """Joystick, gamepad or extra buttons; keyboards and mice have none."""
    return any(0x120 <= k <= 0x13f or 0x2c0 <= k <= 0x2ff for k in keys)


def axis_slots(codes):
    """The game's axis order: x, y, z, rx, ry, rz, then the first two others as slider 1 and 2."""
    slots = {c: c for c in codes if c <= 5}
    for slot, code in zip((6, 7), sorted(c for c in codes if 6 <= c <= 0x0f or c >= 0x28)):
        slots[code] = slot
    return slots


def scaled(value, low, high):
    return 0 if high <= low else max(-1, min(1, round((value - low) / (high - low) * 2 - 1, 3)))


def ior(number, size):
    return 2 << 30 | size << 16 | ord('E') << 8 | number


class Device:
    next_id = 0

    def __init__(self, path):
        self.path, self.last = path, None
        self.fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
        try:
            self.keys = bits(self.ask(0x20 + EV_KEY, KEY_MAX // 8 + 1))
            if not is_controller(self.keys):
                raise ValueError('not a controller')
            codes = bits(self.ask(0x20 + EV_ABS, 8))
            _, self.vid, self.pid, _ = struct.unpack('HHHH', self.ask(0x02, 8))
            self.name = self.ask(0x06, 256).split(b'\0')[0].decode('utf-8', 'replace').strip()
            self.slots = axis_slots(codes)
            self.hat = HAT_X in codes and HAT_Y in codes
            self.limits = {}
            self.load()
        except BaseException:
            os.close(self.fd)
            raise
        self.id = Device.next_id
        Device.next_id += 1

    def ask(self, number, size):
        buffer = bytearray(size)
        fcntl.ioctl(self.fd, ior(number, size), buffer)
        return bytes(buffer)

    def load(self):
        """Reads the whole state: when opened, and after the kernel dropped events."""
        self.down = {b for b in map(button_of, bits(self.ask(0x18, KEY_MAX // 8 + 1))) if b}
        self.axes, self.pov = [0] * 8, [0, 0]
        for code in list(self.slots) + ([HAT_X, HAT_Y] if self.hat else []):
            value, low, high = struct.unpack('6i', self.ask(0x40 + code, 24))[:3]
            self.limits[code] = (low, high)
            self.move(code, value)

    def move(self, code, value):
        if code in self.slots:
            self.axes[self.slots[code]] = scaled(value, *self.limits[code])
        elif self.hat and code in (HAT_X, HAT_Y):
            self.pov[code - HAT_X] = (value > 0) - (value < 0)

    def read(self):
        data = os.read(self.fd, EVENT.size * 256)
        if not data:
            raise OSError('closed')
        for _, _, kind, code, value in EVENT.iter_unpack(data[:len(data) // EVENT.size * EVENT.size]):
            if kind == EV_KEY:
                button = button_of(code)
                if button and value == 0:
                    self.down.discard(button)
                elif button:
                    self.down.add(button)
            elif kind == EV_ABS:
                self.move(code, value)
            elif kind == EV_SYN and code == SYN_DROPPED:
                self.load()
        self.report()

    def report(self):
        state = {'t': 's', 'i': self.id, 'b': sorted(self.down), 'a': self.axes[:], 'h': HAT.get(tuple(self.pov), -1)}
        if state != self.last:
            self.last = state
            emit(state)

    def describe(self):
        return {'i': self.id, 'name': self.name, 'vid': f'{self.vid:04x}', 'pid': f'{self.pid:04x}', 'usage': 4,
                'buttons': max((button_of(k) or 0 for k in self.keys), default=0),
                'axes': sorted(self.slots.values()), 'hat': self.hat, 'path': self.path}


def run():
    devices, skipped, first = {}, {}, True
    while True:
        # The inode changes when a node is made again for another device.
        present = {}
        for path in glob.glob('/dev/input/event*'):
            try:
                info = os.stat(path)
                present[path] = (info.st_ino, info.st_ctime_ns)
            except OSError:
                pass
        changed, opened, denied = first, [], []
        for path in [p for p in devices if p not in present]:
            os.close(devices.pop(path).fd)
            changed = True
        for path, stamp in present.items():
            if path in devices or skipped.get(path) == stamp:
                continue
            try:
                devices[path] = device = Device(path)
                opened.append(device)
                changed = True
            except (OSError, ValueError) as error:
                skipped[path] = stamp
                # Keyboards and mice are always closed to users; only a joystick that cannot be read is worth a message.
                if isinstance(error, PermissionError) and glob.glob(f'/sys/class/input/{os.path.basename(path)}/device/js*'):
                    denied.append(path)
        if changed:
            emit({'t': 'devices', 'list': [d.describe() for _, d in sorted(devices.items())]})
            for device in opened:
                device.report()
        if denied:
            emit({'t': 'error', 'message': f'No permission to read {", ".join(denied)}. Add yourself to the input group (sudo usermod -aG input $USER), then log out and in.'})
        first = False
        for _ in range(200):  # look for new devices at least every 2 s, also while inputs keep coming
            ready = select.select([sys.stdin.fileno()] + [d.fd for d in devices.values()], [], [], 2)[0]
            if sys.stdin.fileno() in ready and not os.read(sys.stdin.fileno(), 4096):
                return
            gone = False
            for path, device in list(devices.items()):
                if device.fd in ready:
                    try:
                        device.read()
                    except BlockingIOError:
                        pass
                    except OSError:
                        os.close(devices.pop(path).fd)
                        gone = True
            if gone:
                emit({'t': 'devices', 'list': [d.describe() for _, d in sorted(devices.items())]})
            if gone or not ready:
                break


if __name__ == '__main__':
    try:
        run()
    except (KeyboardInterrupt, BrokenPipeError):
        pass

// Browser indices identify only this observation session, never Star Citizen slots.
export class InputObserver {
  constructor() {
    this.connections = new Map();
    this.inputs = new Map();
    this.nextConnection = 0;
  }
  disconnect(index) {
    const connection = this.connections.get(index);
    if (!connection) return;
    for (const input of this.inputs.values()) {
      if (input.connection === connection.serial) {
        input.connected = false;
        input.active = false;
      }
    }
    this.connections.delete(index);
  }
  sample(pads, threshold = .15) {
    const present = new Set();
    for (const pad of pads) {
      if (!pad || pad.connected === false) continue;
      present.add(pad.index);
      const signature = JSON.stringify([pad.id, pad.mapping, pad.axes.length, pad.buttons.length]);
      let connection = this.connections.get(pad.index);
      if (connection?.signature !== signature) {
        this.disconnect(pad.index);
        connection = { signature, serial: ++this.nextConnection, baseline: [...pad.axes] };
        this.connections.set(pad.index, connection);
      }
      const observe = (kind, index, value, delta, active) => {
        const key = `${connection.serial}:${kind}:${index}`;
        let input = this.inputs.get(key);
        if (!input && !active) return;
        if (!input) {
          input = { key, connection: connection.serial, padIndex: pad.index, padId: pad.id, kind, index };
          this.inputs.set(key, input);
        }
        Object.assign(input, { value, delta, active, connected: true });
      };
      pad.buttons.forEach((button, index) => observe('button', index, button.value, 0, button.pressed || button.value > .5));
      pad.axes.forEach((value, index) => {
        const delta = value - connection.baseline[index];
        const previous = this.inputs.get(`${connection.serial}:axis:${index}`);
        const active = Math.abs(delta) > threshold * (previous?.active ? .6 : 1);
        observe('axis', index, value, delta, active);
      });
    }
    for (const index of this.connections.keys()) if (!present.has(index)) this.disconnect(index);
  }
}

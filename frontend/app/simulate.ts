// Connection (logic) test of the net list. Not an electrical (SPICE) simulation.
export type Comp = { uuid: string; ref: string; component_id: string };
export type Net = { name: string; pins: string[] };
type Link = [string, string, boolean, boolean]; // from, to, one way, zero resistance

export const isSwitch = (c: Comp) => c.component_id.startsWith("Switch:");

export function simulate(comps: Comp[], nets: Net[], plus: string, minus: string, pressed: string[]) {
  const node: Record<string, string> = {};
  nets.forEach(n => n.pins.forEach(k => node[k] = n.name));
  const pin = (c: Comp, n: number) => node[`${c.uuid}:${n}`] ?? `open ${c.uuid}:${n}`;
  const links: Link[] = [];
  for (const c of comps) {
    const [lib, name] = c.component_id.split(":");
    if (isSwitch(c)) { if (pressed.includes(c.uuid)) links.push([pin(c, 1), pin(c, 2), false, true]); }
    else if (["Device:L", "Device:Fuse"].includes(c.component_id)) links.push([pin(c, 1), pin(c, 2), false, true]);
    else if (c.component_id === "Device:R") links.push([pin(c, 1), pin(c, 2), false, false]);
    else if (lib === "Diode" || name === "D") links.push([pin(c, 2), pin(c, 1), true, false]); // pin 2 anode, pin 1 cathode
    else if (lib === "Regulator_Linear" && name.startsWith("L78")) links.push([pin(c, 1), pin(c, 3), true, false]);
  }
  const reach = (start: string, reverse: boolean, zeroOnly = false) => {
    const seen = new Set([start]);
    for (const at of seen) for (const [a, b, oneWay, zero] of links) {
      if (zeroOnly && !zero) continue;
      const [from, to] = reverse ? [b, a] : [a, b];
      if (from === at) seen.add(to);
      else if (!oneWay && to === at) seen.add(from);
    }
    return seen;
  };
  const hi = reach(plus, false), lo = reach(minus, true), hardHi = reach(plus, false, true), hardLo = reach(minus, true, true);
  const short = hardHi.has(minus);
  const results = comps.flatMap(c => {
    const [lib, name] = c.component_id.split(":");
    if (c.component_id === "Device:LED") {
      const on = !short && hi.has(pin(c, 2)) && lo.has(pin(c, 1));
      const bare = on && hardHi.has(pin(c, 2)) && hardLo.has(pin(c, 1));
      return [{ ref: c.ref, on, text: bare ? "ON, but no resistor: LED will burn" : on ? "ON" : "off" }];
    }
    if (["Device:Buzzer", "Device:Speaker", "Motor:Motor_DC"].includes(c.component_id)) {
      const a = pin(c, 1), b = pin(c, 2), on = !short && ((hi.has(a) && lo.has(b)) || (hi.has(b) && lo.has(a)));
      return [{ ref: c.ref, on, text: on ? "has power" : "no power" }];
    }
    if (["74xx", "4xxx", "Amplifier_Operational", "Amplifier_Audio", "RF_Module", "Timer", "MCU_Microchip_ATmega"].includes(lib) || name.startsWith("LM317")) {
      const keys = Object.keys(node).filter(k => k.startsWith(c.uuid + ":")).map(k => node[k]);
      const on = !short && keys.some(n => hi.has(n)) && keys.some(n => lo.has(n));
      return [{ ref: c.ref, on, text: on ? "power path found (behaviour not tested)" : "no power path" }];
    }
    return [];
  });
  return { short, results };
}

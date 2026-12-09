'use strict';
// PR #276 moves feature code out of VisualAgentMapView into controllers the view creates on first use (lazy getters such
// as `view.chatSend`). A test that drives view methods on a plain fake object (`{ map, plugin, ... }` used as `this`) gives
// the fake the same getters here, so `fake.argumentCtl` is a real controller whose `view` is the fake.
function controllerGetters(ViewClass) {
  const getters = new Map();
  for (let proto = ViewClass.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto))
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto)))
      if (descriptor.get && !descriptor.set && !getters.has(name) && /this\._\w+ \?\?= new \w+\(this\)/.test(String(descriptor.get))) getters.set(name, descriptor.get);
  return getters;
}

// Members each controller took from the view (fields and methods), so values a fake sets on itself reach the controller.
const MOVED = require('./support-view-moved.json');

/**
 * Defines the view's controller getters on `fake` (a controller field the fake already has is kept) and returns the fake.
 * When a controller is first made, each member it took from the view that the fake sets itself (a field value or a stub)
 * is handed to the controller, and the fake's property then reads and writes the controller's.
 */
function installControllers(ViewClass, fake) {
  for (const [name, get] of controllerGetters(ViewClass)) {
    if (Object.prototype.hasOwnProperty.call(fake, name)) continue;
    let made = null;
    Object.defineProperty(fake, name, {
      configurable: true,
      enumerable: false,
      get() {
        if (made) return made;
        made = get.call(fake);
        for (const member of MOVED[name] ?? []) {
          if (!Object.prototype.hasOwnProperty.call(fake, member)) continue;
          made[member] = fake[member];
          const controller = made;
          Object.defineProperty(fake, member, { configurable: true, enumerable: true, get: () => controller[member], set: value => { controller[member] = value; } });
        }
        return made;
      }
    });
  }
  return fake;
}

module.exports = { installControllers, controllerGetters };

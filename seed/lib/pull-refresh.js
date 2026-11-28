// The phone delivers a finger's pan as scroll packets. Count only the drag left over at the top of the page.
export const REFRESH_PULL = 76;

export class RefreshPull {
  #tracking = false;
  distance = 0;

  reset() {
    this.#tracking = false;
    this.distance = 0;
  }

  /**
   * Inside the scroller we see the gesture start and end, and take the packets while stretched. Outside it
   * we only see the packets that couldn't scroll the page: a downward one is the top edge. Neither a short
   * pull nor the momentum after a finger lifts can run an update.
   * @param {import("gpui-kit").ScrollWheelEvent} event @param {boolean} atEdge
   * @returns {"hold" | "refresh" | undefined} Whether this packet belongs to the pull.
   */
  step({ delta: { x, y }, delta_lines, touch_phase: phase }, atEdge) {
    if (delta_lines !== undefined) return;
    if (atEdge) {
      if (this.#tracking && x === 0 && y > 0 && (phase === "started" || phase === "moved")) {
        this.distance = y;
        return "hold";
      }
      return;
    }
    if (phase === "started") {
      this.reset();
      this.#tracking = x === 0;
      return;
    }
    if (phase === "moved") {
      if (this.distance <= 0) return;
      this.distance = Math.max(0, this.distance + y);
      return "hold";
    }
    const held = this.distance > 0;
    const ready = held && phase === "ended" && this.distance + y >= REFRESH_PULL;
    this.reset();
    return ready ? "refresh" : held ? "hold" : undefined;
  }
}

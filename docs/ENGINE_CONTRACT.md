# Elera Automation Engine Contract

Status: normative design contract  
Contract version: 1.5
Last reconciled with the implementation: 2026-12-27

This document defines the rules and ownership boundaries for Auto Wire, Auto Layout, Clean and Validation. It supersedes descriptive comments inside individual engine files when those comments conflict with this contract.

For an operational flowchart of every engine and a worked diagnosis of non-orthodox breadboard routing, see [SELF_HEALING_ENGINE.md](SELF_HEALING_ENGINE.md).

"Self-healing" does not mean that Elera may silently redesign a user's circuit. It means that every automated command follows a guarded loop:

1. Snapshot the last valid source state.
2. Normalize input and plan without mutation.
3. Check electrical, physical and command-specific postconditions.
4. Commit one coherent result.
5. If planning or verification fails, restore the snapshot and return an actionable diagnostic.

The contract remains healthy through stable rule IDs, regression evidence, a machine-checked traceability registry and an explicit implementation-drift ledger.

## Implementation scope

The rules apply to whichever engine the editor runs. Today that is the schema-4 physical engine in `src/physical/` (with shared definitions in `src/core/`). Some wording below, such as `physicalPlan`, locked placements and capacity alternatives, comes from the earlier schema-v2 engine (`src/store.js`, `src/services/`, `src/core/breadboard-planner.js`), which was removed on 2026-10-11. Rules proven only there are tracked in `GAP-11`; see [PROJECT_STATUS.md](PROJECT_STATUS.md#two-engines-in-one-repository).

## Authority and priorities

When two objectives conflict, use this order:

1. Electrical safety and correct net identity.
2. Legal physical connectivity and exclusive hole occupancy.
3. Locked user intent and existing valid manual placements.
4. Complete realization; never hide a disconnected endpoint.
5. Readability: direct paths, rail buses, fanout and low visual crossing count.
6. Short total conductor length and few bends.
7. Compact and visually balanced placement.

A lower priority must never be traded for a higher-priority violation. For example, a shorter route may not cross a component body, and a compact pushbutton placement may not short both sides of the switch.

## State layers and ownership

| Layer | Authoritative data | Persisted | May be changed by |
| --- | --- | --- | --- |
| Logical circuit | Components, component pins, logical connections/nets, generated-helper provenance | Yes | Manual editing, validated AI `change_circuit`, Auto Wire, the Auto Wire stage of user-facing Auto Layout |
| User constraints | Locks and explicitly retained board mount constraints | Yes | Manual placement and lock controls |
| Physical realization | Board resources, rigid placements, contacts, terminal/rail assignments and conductors in `physicalPlan` | Derived; only explicit constraints persist | Auto Layout, or Auto Wire rebuilding around unchanged mounts |
| Route geometry | Conductor waypoints and route mode | No | Clean, route-only operations, and the routing stage of user-facing Auto Layout |
| View state | Pan, zoom, selection, hover and tooltips | No | Editor UI only |

The DOM, SVG bounding boxes and registered Wokwi pin elements are rendering adapters. They are not the source of logical connectivity or breadboard topology. Pure planners in `src/core` and `src/physical` must be runnable without a browser.

Logical endpoints must never be rewritten into breadboard-hole endpoints. A physical contact maps a logical endpoint to a hole; a physical conductor joins contacts or connectors. Internal terminal-strip and rail connectivity comes from the board model and is not represented by fake visible wires.

## Command mutation contract

| Command | Logical connections | Helper components | Component/board position | Hole and rail assignment | Waypoints | Failure behavior |
| --- | --- | --- | --- | --- | --- | --- |
| Auto Wire | May assign or replace in-scope generated connections | May insert deterministic required helpers | Must not move anything | Must preserve every existing valid mount; may rebuild conductors around those fixed mounts and plug in the helpers it adds | Invalidated when connectivity changes; Clean owns optimization | No destructive partial rewrite of an endpoint that could not be reassigned |
| Auto Layout (UI composition) | Runs Auto Wire as its logical prerequisite | May insert deterministic required helpers | May move unlocked items and board resources | May repack unlocked placements; locked placements are hard constraints | Routes the completed scene | No mutation when capacity or legality cannot be proven; offer verified alternatives |
| Arrange Components | Must not change | Must not change | May move unlocked items and board resources | May repack unlocked placements; locked placements are hard constraints | Must preserve persisted route intent; derived display routes may refresh | Preserve the original semantic circuit if placement fails |
| Auto Route / Clean | Must not change | Must not change | Must not change | Must not change | May replace only route geometry | Keep the previous path for an unresolved conductor and report it |
| Validation | Read-only | Read-only | Read-only | Read-only | Read-only | Always return structured findings; never repair by mutation |

There is exactly one placement owner per command. Auto Wire cannot run a second layout algorithm. Clean cannot improve placement. Validation cannot fix the issue it reports.

## Guarded command pipeline

```mermaid
flowchart LR
    A["Snapshot source state"] --> B["Normalize schema"]
    B --> C{"Command owns semantic wiring?"}
    C -- Yes --> C1["Plan and validate logical wiring"]
    C -- No --> C2["Fingerprint and preserve logical wiring"]
    C1 --> D{"Placement requested or mounts exist?"}
    C2 --> D
    D -- No --> H["Check command postconditions"]
    D -- Yes --> E["Prove board feasibility and place rigid footprints"]
    E --> F["Synthesize contacts, strips, rails and conductors"]
    F --> G["Route current physical conductors"]
    G --> H
    H --> I{"Valid complete result?"}
    I -- Yes --> J["Commit one history transaction"]
    I -- No --> K["Restore snapshot and return diagnostic or alternatives"]
```

The service layer adapts editor state into planner input and commits output. It must not contain an independent competing planner. A user-confirmed board addition or replacement reruns the same pipeline from the original snapshot.

## Core invariants

- **CORE-01 — Logical/physical separation.** Logical nets contain component-pin endpoints only. Breadboard holes exist only in physical contacts and conductors.
- **CORE-02 — Determinism.** Equal normalized input and equal constraints produce equal pin assignments, placements, conductor identities, colors and routes. Ties use stable IDs, pin names and hole IDs.
- **CORE-03 — Atomicity.** Auto Wire, validated pin connections, and Auto Layout commit a coherent result or preserve the last valid state. One toolbar command produces one undo step.
- **CORE-04 — Rigid geometry.** A footprint may translate and use an allowed rotation with one uniform 2.54 mm pitch-derived scale. It may never stretch pins independently.
- **CORE-05 — Constraint preservation.** Locked items never move. Auto Wire treats all existing valid breadboard mounts as fixed even when they are not persisted as user locks.
- **CORE-06 — Bounded planning.** Planning must terminate without waiting indefinitely for DOM registration. Unsupported or unresolved parts produce diagnostics instead of blocking readiness.
- **CORE-07 — Stable diagnostics.** Engine diagnostics use stable codes and structured context. The UI translates them into student-facing messages.
- **CORE-08 — Authoritative pin capabilities.** Controller capability queries, exact-pin connection validation, physical footprints and Auto Wire derive controller pins from the component definition's `autoWirePins` inventory. AI-specific duplicate pin catalogs are forbidden.

## Auto Wire rules

- **AW-01 — Scope.** Rewire only eligible, requested components. Preserve unrelated manual logical connections.
- **AW-02 — Compatible pin assignment.** Respect metadata roles: VCC to a compatible supply, GND to ground, I2C SDA/SCL to A4/A5 on Uno, PWM to PWM, analog to analog, and other signals to eligible digital pins.
- **AW-03 — Nearest compatible header.** Among free compatible Arduino pins, choose the physically nearest pin to the component endpoint. Apply stable pin-name ordering when distances tie. Honor component `avoidPins` metadata.
- **AW-04 — Shared supply nets.** VCC and GND are shared logical domains, not one independent source net per component. Physical rail fanout is decided later.
- **AW-05 — Generated helpers.** When the safety preference is enabled, LED current-limiting resistors are ordinary logical components with deterministic IDs, color- and voltage-aware values, and provenance. Repeating Auto Wire replaces rather than duplicates them. When disabled, Auto Wire may connect the LED directly but validation must warn about the missing resistor.
- **AW-06 — Existing breadboard realization.** If mounted parts exist, rebuild the physical plan using every current mount, rotation and anchor hole as a hard constraint. Failure leaves the existing realization untouched.
- **AW-07 — Direct connectivity.** Do not introduce a breadboard merely to connect endpoints that are clearer and electrically valid as a direct connection.
- **AW-08 — Net colors.** Ground is black, power is red, conflicts are red-alert, and signal nets receive deterministic distinct palette colors. Every conductor in one logical net shares its net color.
- **AW-09 — Controller ownership.** With multiple compatible controllers, each auto-wired component has one stable controller owner. Preserve an existing valid owner; otherwise choose deterministically by whole-component role feasibility, remaining capacity, physical distance and stable controller ID. Pin use, I2C reservations and supply domains are independent per controller. Never join controller supply domains automatically.
- **AW-10 — Breadboard-aware realization.** Auto Wire stores component-pin netlist intent separately from physical conductors. For mounted pins it collapses fixed breadboard groups, generates only the minimum missing jumpers, reserves a distinct free socket per jumper end, and leaves all component placements unchanged. A present but unused breadboard has no effect on direct wiring.
- **AW-11 — Finish what is there.** Auto Wire reads the student's own wires and parts first. A pin that already reaches a board pin, directly or through a resistor, is left alone; a joined or unused resistor of a sensible LED value is used instead of adding another; a board pin given in an earlier run is kept while it is still free; and two parts already joined are not given two board pins. Generated wires never replace or duplicate a hand-drawn connection.
- **AW-12 — Helpers are plugged in.** A resistor Auto Wire adds for a part in a breadboard is mounted beside that part when a legal spot exists, and stays loose otherwise. Nothing that was already on the canvas moves.
- **AW-13 — Short, clear jumpers.** Holes, rails and the leg used (either side of a pushbutton) are chosen by the jumper they give: length, bends, crossings and passing over part bodies, not straight-line distance alone.
- **AW-14 — Requested pins.** A board pin the student or the AI assistant asked for (`requestedPins`) is reserved before any other pin is chosen and is used exactly, or the plan fails with the reason. A buzzer accepts any digital pin, because `tone()` needs no PWM. A pin with the `gpio` capability (A0 to A5 on an Uno) carries a digital signal only when it was asked for or already used; it is never picked for one. Two parts may trade their pins in one request.
- **AW-15 — Circuits in line stay as built.** A switch the student put between power (or a board pin) and another part is not grounded, and a part fed by a switch, a transistor or a sensor does not get a second board pin.

Pin exhaustion is not permission to delete a previously valid connection. It returns `NO_COMPATIBLE_ARDUINO_PIN` with the component, pin and required role.

## Auto Layout and breadboard rules

### Placement ownership

- **AL-01 — One layout branch.** A circuit with a physical breadboard plan uses the breadboard-scene layout. A direct circuit uses the original Arduino top/bottom-row layout. The branches never run sequentially over the same scene.
- **AL-02 — Header affinity.** Place the breadboard above or below the Uno according to the exit direction of the signal headers actually used. Align using signal conductors, not power/ground feeders.
- **AL-03 — Direct scene.** In a non-breadboard circuit, classify components by their primary Arduino connection, keep series helpers with their owner, distribute rows without overlap and retain locked positions.
- **AL-04 — Mounted arrangement.** The combined Auto Layout command may move parts that are already plugged into a breadboard, within that breadboard. Parts stand in one row in the order of the board pins they use, legs in the half that faces the controller, bodies leaning away from it, each series resistor beside its part, with an open hole for every wired leg. A few spacings and orders are wired and routed for real, and the easiest to read is kept (wire length, bends, crossings, wires over bodies, stacked or overhanging parts, modules lying on their side). A result must be the same electrical circuit with no new breadboard error. Signal pins picked in the same run may be exchanged between parts to untangle wires; pins from an earlier run may not. Stable component IDs break ties.
- **AL-05 — Multiple-controller clusters.** Auto Layout builds one cluster per controller ownership group, lays out each cluster using its own direct or breadboard branch, then packs clusters without overlap. Explicit cross-controller nets are preserved and routed between clusters; they do not merge ownership or supply domains.
- **AL-06 — Physical-stage topology preservation.** The independently callable Arrange Components stage changes placement only. It never invokes Auto Wire, creates or removes wires, changes endpoints or pin assignments, inserts helpers, or changes persisted route intent. The user-facing Auto Layout command may compose Auto Wire before this stage.
- **AL-07 — Board clearance.** In a breadboard scene, every free/off-board component stays outside the breadboard body and clearance margin. Layout may move the board cluster or the free component, but it never mounts that component implicitly. Breadboards of one controller are placed next to each other, never on top of each other.
- **AL-08 — Generated-helper mounting.** A helper generated by Auto Wire may be mounted beside an already-mounted owner when every pin has a legal free socket and body keepouts remain clear. Auto Layout prefers the compact five-hole/four-pitch horizontal resistor, tries other horizontal lead spans next, and uses the upright package only as a legal capacity fallback. Series helpers are oriented as a monotonic incoming jumper → resistor → LED → outgoing jumper chain, leaving jumper groups outside the two components instead of folding the resistor back across the LED. User-placed free components are never mounted implicitly. Physical realization runs again after the helper mount so fixed breadboard copper suppresses redundant jumpers.
- **AL-09 — Leave tidy work alone.** Parts of a hand-wired circuit stay in their holes unless they are stacked, hang off the board, face away from the controller, or another arrangement is much easier to read. When a hand-wired part does move, its wires are plugged in again as the student's own, with the same IDs and colour. A circuit that is already about as tidy as the best arrangement found is not moved, so running the command twice changes nothing.
- **AL-10 — Room for new parts.** A part added from the library, by the AI assistant or by a goal build goes to the right of the parts already in the breadboard, on unused strips, with room for the resistor an LED will need. A loose module goes to the first clear place beside the breadboard, never on top of a board.

### Breadboard electrical model

- **BB-01 — Actual topology.** A half board has 300 terminal holes arranged as A-J by 1-30 and 100 rail holes. Each five-hole A-E or F-J column group is internally connected. Each modeled rail segment is a bus.
- **BB-02 — Exclusive holes.** One hole accepts at most one component lead or jumper endpoint. A jumper endpoint cannot share a component-lead hole.
- **BB-03 — Exclusive groups.** One internally connected terminal group belongs to at most one logical net. Assigning two different nets is an accidental short.
- **BB-04 — Internal connectivity is invisible.** Endpoints sharing a valid terminal group need no drawn jumper. Their internal path has zero visual length.
- **BB-05 — Rail distribution.** Use one source feeder per supply net and used rail segment. On an unsplit half board, use one rail bus per net whenever it has capacity; link rails only when split topology, multiple boards or capacity requires it. Allocate unique, nearby holes for local branches. Never branch multiple drawn wires from one rail hole.
- **BB-06 — Direct versus realized nets.** Mountable through-hole endpoints may use terminal strips; shared supply nets may use rails; connections that gain no clarity from the board remain direct.
- **BB-07 — Jumper connectors.** Infer male-male, male-female or female-female jumper ends from both endpoint connector types. Do not infer gender from wire color or net kind.
- **BB-08 — Body clearance.** Jumper segments may not run underneath a mounted component body. The source and destination component bodies are excluded only for their own escape segments.
- **BB-09 — Legal switch placement.** A four-leg pushbutton must use a registered rigid footprint in a legal 90° or 270° trench-straddling orientation. Internally common legs cannot collapse two distinct switch nets into one strip.
- **BB-10 — Explicit socket state.** Every stable socket has a derived `FREE`, `COMPONENT_PIN`, or `WIRE_ENDPOINT` state. Component-body keepouts and routed paths are separate geometry and never masquerade as socket occupancy.
- **BB-11 — Resistor variants.** One resistor electrical type has three presentations: the unchanged original Wokwi axial resistor for free-space/direct circuits, a compact horizontal breadboard package occupying exactly five hole positions (four pitch intervals), and an upright breadboard package. Horizontal packages may use other legal lead spans without scaling the body. Changing the physical package never changes pin identity, resistance, or circuit intent.

### Capacity and objective function

- **CAP-01 — Proof of capacity.** Free-hole counts are diagnostics, not proof. A board fits only if the planner finds a complete legal placement, net-group assignment and conductor realization.
- **CAP-02 — Recovery order.** Try repacking unlocked parts, adding a same-size board, then replacing with the smallest supported larger board. Only alternatives that have already produced a complete plan may be offered.
- **CAP-03 — User authority.** Adding or replacing hardware requires confirmation. Cancelling changes nothing.

After hard constraints pass, placement is compared lexicographically:

1. Fewer physical jumpers by sharing same-net terminal groups.
2. No body overlap and no blocked jumper holes.
3. Preserve current valid positions where possible.
4. Shorter connection distance to the related Arduino signal header.
5. Shorter total local conductor length.
6. Fewer bends and crossings.
7. Stable board, component and hole IDs.

## Clean and routing rules

- **CL-01 — Geometry only.** Clean may alter `waypoints` and route mode. It cannot add/delete wires, change endpoints, nets, colors, jumper types, positions, rotations, mount holes or board topology.
- **CL-02 — Pin escape.** A wire leaves a non-breadboard header perpendicular to the header edge far enough to clear its component before turning. Source and destination components are excluded from middle-route obstacles.
- **CL-03 — Fanout.** Adjacent header wires receive distinct lanes before obstacle routing. Clean must not stack multiple segments on the same lane merely because that path is shortest.
- **CL-04 — Obstacle safety.** Middle segments are orthogonal and must avoid inflated component bounds. A path crossing a body is invalid, not merely expensive.
- **CL-05 — Breadboard-local routing.** A conductor whose endpoints are holes on the same board stays inside that board, tries a direct segment first, avoids mounted bodies and then chooses the shortest candidate with the fewest points.
- **CL-06 — Global route cost.** Among valid routes, minimize Manhattan length plus bend cost and a strong near-overlap penalty. Stable net and endpoint order makes the result deterministic.
- **CL-07 — Failure isolation.** Failure to resolve one conductor's pins preserves its previous path, routes other conductors and reports the failed conductor ID.
- **CL-08 — Existing nets only.** Route-only operations consume the current semantic wires and may change route intent/derived paths only. They cannot create, delete, merge, split, or retarget a net.
- **CL-09 — Surface keepout.** Automatic routes treat a breadboard body as a hard obstacle unless the wire has a physical endpoint on that breadboard. Merely having a breadboard in the scene never permits unrelated direct wires to cross it.
- **CL-10 — Ortho or Free.** The toolbar's Ortho/Free switch shapes only the wires the student draws by hand after switching: right angles in Ortho, straight legs between the clicked points in Free. Automatic routes always bend at right angles. Switching changes no existing wire, and editing a wire keeps the shape it already has.

Routing order is signal, I2C, power, then ground. This lets visually important signal lanes claim simple corridors first while rail-based supply wiring remains local.

## Validation rules

- **VAL-01 — Read-only layers.** Logical checks read source logical wires. Physical checks read contacts, placements and renderable physical conductors. Validation never substitutes one layer for the other or mutates either.
- **VAL-02 — Structured result.** Return `{ errors, warnings, info, all }`. Each finding has a stable `id`, `severity`, actionable `message` and optional `instanceId`, `pinName` and `relatedIds`.
- **VAL-03 — Severity.** Error means electrically unsafe or impossible; warning means likely incorrect or risky; info means optional guidance. Layout aesthetics alone are not electrical errors.
- **VAL-04 — Logical checks.** Detect no board, missing LED resistor, current overload/high current, illegal duplicate signal-pin use, serial-pin conflicts, missing VCC/GND, wrong I2C pins, unconnected components and floating required pins. Also detect controller I/O pins shorted to a supply or to each other, switch contacts that bridge power and ground, reversed LEDs, LED current outside safe limits for the series resistor, a part's own terminals sharing a net, 5 V parts on a 3.3 V supply or driving 3.3 V inputs, coils and motors (relays, stepper and DC motors) driven straight from a pin, display segments without a resistor, and a non-I2C part on a pin that carries I2C. Electrical limits come from metadata (`supplyVoltage`, `i2cAddress`, `switchContacts`, `needsDriver` on the part; capabilities, constraints and current limits in the board pin table), never from hard-coded part IDs.
- **VAL-05 — Breadboard checks.** Detect missing/useful board guidance, insufficient capacity, unknown holes, occupied holes, placement overlap, incompatible or illegal footprints, disconnected mounted contacts and power-to-ground shorts.
- **VAL-06 — Bus awareness.** Shared protocols and supply domains may legally have multiple endpoints. Duplicate-pin validation distinguishes a bus from accidentally assigning unrelated point-to-point signals to one Arduino pin. Devices on one I2C bus must have distinct addresses.
- **VAL-07 — Postcondition gate.** A newly planned physical result cannot be committed with a new error-level short, overlap, illegal footprint, invalid hole or disconnected required endpoint.
- **VAL-09 — Planned wires.** `incomplete-net` names the part pins that are no longer joined to their planned controller pin (or to the first planned pin when the net has no controller pin), with the part as `instanceId`. The same pin is not also reported as `floating-pin`, `missing-vcc` or `missing-gnd`.
- **VAL-08 — Exact controller-pin compatibility.** An exact-pin mutation derives the ordinary endpoint's required role from component metadata, checks the selected controller pin's capabilities/constraints, rejects hard incompatibilities transactionally, and returns non-fatal pin concerns as warnings.

The physical validator's finding IDs are suffixed with the affected item where relevant (for example `pin-mismatch:<component>:<pin>`):

- Physical: `missing-footprint`, `invalid-placement`, `occupied`, `broken-wire`, `loop-wire`, `invalid-wire-hole`, `incomplete-net`, `breadboard-net-conflict`, `redundant-wire`, `no-controller`, `empty-project`.
- Electrical (`src/physical/electrical-validation.js`): `power-short`, `supply-conflict`, `io-short`, `io-tied`, `switch-short`, `current-overload`, `current-high`, `under-voltage`, `signal-over-voltage`, `needs-driver`, `pin-mismatch`, `pin-constraint`, `duplicate-pin`, `missing-vcc`, `missing-gnd`, `reversed-supply`, `no-supply`, `led-no-resistor`, `led-reversed`, `led-current`, `i2c-address-conflict`, `shorted-pins`, `floating-pin`, `unconnected`.

Legacy IDs map onto these as follows: `no-board` is `no-controller`; `i2c-wrong-sda`/`i2c-wrong-scl` are `pin-mismatch` on the I2C pin; `servo-serial` is `pin-constraint` for any device on a constrained pin; `breadboard-short` is `power-short`; `breadboard-invalid-hole`, `breadboard-occupied-hole`, `breadboard-invalid-placement`, `breadboard-placement-overlap`, `breadboard-footprint` and `breadboard-footprint-short` are covered by `invalid-wire-hole`, `occupied` and `invalid-placement`; `breadboard-disconnected-net` is covered by `floating-pin` and `unconnected`. `breadboard-useful` is not ported because it fired on most scenes, and `breadboard-capacity` is not a validation finding in the live engine because free-hole counts are not proof of capacity (`CAP-01`); see `GAP-10`.

Finding IDs in the removed legacy `validation-engine.js`, kept for reference:

`no-board`, `led-no-resistor`, `current-overload`, `current-high`, `duplicate-pin`, `servo-serial`, `missing-vcc`, `missing-gnd`, `i2c-wrong-sda`, `i2c-wrong-scl`, `unconnected`, `floating-pin`, `breadboard-required`, `breadboard-useful`, `breadboard-capacity`, `breadboard-invalid-hole`, `breadboard-occupied-hole`, `breadboard-invalid-placement`, `breadboard-placement-overlap`, `breadboard-footprint`, `breadboard-footprint-short`, `breadboard-disconnected-net`, and `breadboard-short`.

## Manual interaction recovery

- **INT-01 — Click is read-only.** Selection, hover and pin registration cannot move or replan a component.
- **INT-02 — Drag threshold.** A pointer action becomes a drag only after the editor threshold is crossed.
- **INT-03 — Atomic mounted edit.** Before dragging or rotating a mounted part, snapshot instances, logical wires and the physical plan. Rebuild with all mounts constrained. On failure, restore the entire snapshot.
- **INT-04 — Board movement.** Moving a breadboard carries its mounted parts and physical conductor geometry as one scene operation.
- **INT-05 — Snap result.** A successful manual drop aligns the complete rigid footprint, not merely the closest visible pin.
- **INT-06 — Deleting a part keeps other parts joined.** Deleting parts removes their own wires and the jumpers that only served them. A wire Auto Wire made for a shared net (5V, GND) stays while the pins left on that net still need it, and its `logicalTerminals` drop the deleted pins.
- **INT-07 — The plan follows hand rewiring.** When the user rewires a part pin from its planned controller pin to another pin of the same controller, `netlistIntent` takes the new pin, so the old pin is not reported as missing. Electrical validation still judges whether the new pin suits the part.

## Recovery and feedback matrix

| Condition | Engine response | User-facing action |
| --- | --- | --- |
| No Arduino | Preserve state; `NO_ARDUINO` | Add an Arduino Uno |
| No compatible header pin | Preserve the affected previous connection; `NO_COMPATIBLE_ARDUINO_PIN` | Free or manually choose a compatible pin |
| Required breadboard missing | Return `needs-resource-action` with a proven board plan | Confirm Add breadboard or cancel |
| Current board cannot fit | Return `INSUFFICIENT_BOARD_CAPACITY` and only proven alternatives | Add board, replace with larger board, review locks, or cancel |
| Locked footprint is illegal | Preserve state and identify the component/anchor | Unlock, rotate or move the component |
| Placement would short two nets | Preserve state and identify both nets/group | Move or rotate the part |
| Router cannot resolve a pin | Keep that conductor's previous path and route the rest | Identify the component/pin needing registration or metadata |
| Post-validation introduces an error | Roll back the command | Show the blocking finding and affected items |

## Traceability registry

The rows between the markers are parsed by `test/engine-contract.test.js`. Rule IDs must be unique and every referenced implementation and regression file must exist.

<!-- engine-contract:start -->
| Rule | Requirement | Implementation | Regression evidence |
| --- | --- | --- | --- |
| `CORE-01` | Logical and physical connectivity remain separate | `src/physical/model.js`, `src/physical/connectivity.js` | `test/physical-core.test.js`, `test/physical-interaction.test.js` |
| `CORE-02` | Auto Wire planning is deterministic | `src/core/auto-wire-planner.js` | `test/auto-wire-planner.test.js` |
| `CORE-03` | Planning is atomic and one command is one history action | `src/physical/automation.js`, `src/physical/circuit-store.js` | `test/physical-automation.test.js` |
| `CORE-04` | Footprints use rigid 2.54 mm geometry | `src/core/component-geometry.js`, `src/core/part-registry.js` | `test/component-geometry.test.js`, `test/part-registry.test.js` |
| `CORE-06` | Planning does not wait for DOM registration | `src/circuit-app.js`, `src/core/component-geometry.js` | `test/component-geometry.test.js` |
| `CORE-08` | Controller pin capabilities have one component-metadata source | `src/component-library.js`, `src/core/pin-capabilities.js` | `test/ai-circuit-change.test.js` |
| `AW-02` | Pin roles select compatible active-MCU headers | `src/core/auto-wire-planner.js` | `test/auto-wire-planner.test.js` |
| `AW-03` | Signals choose the nearest compatible header | `src/core/auto-wire-planner.js` | `test/auto-wire-planner.test.js` |
| `AW-04` | Supply domains are shared | `src/core/auto-wire-planner.js` | `test/auto-wire-planner.test.js` |
| `AW-05` | Generated resistors are deterministic and idempotent | `src/core/auto-wire-planner.js` | `test/auto-wire-planner.test.js` |
| `AW-06` | Auto Wire preserves mounted footprints | `src/physical/automation.js`, `src/physical/breadboard-auto-wire.js` | `test/physical-automation.test.js` |
| `AW-08` | Each net has one wire colour: ground black, power red, up to twelve signal nets distinct | `src/physical/automation.js` | `test/engine-rules.test.js` |
| `AW-09` | Components keep stable controller ownership and independent controller budgets | `src/core/auto-wire-planner.js`, `src/physical/automation.js` | `test/auto-wire-planner.test.js`, `test/physical-automation.test.js` |
| `AW-10` | Mounted nets collapse fixed groups and reserve only required jumper holes | `src/physical/breadboard-auto-wire.js`, `src/physical/automation.js` | `test/physical-core.test.js`, `test/physical-automation.test.js` |
| `AW-11` | Auto Wire finishes a half-built circuit with the parts and wires that are there | `src/physical/existing-wiring.js`, `src/core/auto-wire-planner.js` | `test/breadboard-arrange.test.js` |
| `AW-12` | Resistors added by Auto Wire are plugged in beside their part | `src/physical/automation.js` | `test/breadboard-arrange.test.js`, `test/physical-automation.test.js` |
| `AW-14` | Requested board pins are kept exactly or the plan fails | `src/core/auto-wire-planner.js`, `src/physical/automation.js` | `test/ai-circuit-change.test.js` |
| `AW-15` | A switch, transistor or sensor in line with a part is left as built | `src/physical/existing-wiring.js`, `src/ai/circuit-change.js` | `test/ai-circuit-change.test.js` |
| `AL-01` | Direct and breadboard scenes use separate layout branches | `src/physical/automation.js`, `src/physical/direct-layout-v2.js` | `test/physical-automation.test.js` |
| `AL-02` | Placement follows active header affinity | `src/physical/automation.js` | `test/physical-automation.test.js` |
| `AL-04` | Auto Layout arranges plugged-in parts into a tidy row without changing the circuit | `src/physical/breadboard-layout.js`, `src/physical/automation.js` | `test/breadboard-arrange.test.js` |
| `AL-05` | Multiple controllers use independently laid-out non-overlapping clusters | `src/physical/automation.js` | `test/physical-automation.test.js` |
| `AL-06` | The physical-only arrangement stage preserves semantic wires and route intent | `src/physical/automation.js` | `test/physical-automation.test.js` |
| `AL-07` | Free components and breadboards remain clear of each other | `src/physical/automation.js` | `test/physical-automation.test.js`, `test/breadboard-arrange.test.js` |
| `AL-08` | Combined Auto Layout may legally mount only its generated helper and then re-realize connectivity | `src/physical/automation.js`, `src/physical/breadboard-auto-wire.js` | `test/physical-automation.test.js` |
| `AL-09` | Tidy hand-built circuits keep their holes, and moved hand wires stay the student's own | `src/physical/automation.js`, `src/physical/breadboard-layout.js` | `test/breadboard-arrange.test.js` |
| `AL-10` | New parts get room and never land on a board | `src/physical/breadboard-layout.js`, `src/components/circuit-canvas.js` | `test/breadboard-arrange.test.js` |
| `BB-01` | One canonical board registry models terminal, trench and rail topology | `src/core/breadboard-topology.js`, `src/core/board-registry.js` | `test/board-registry.test.js`, `test/physical-core.test.js` |
| `BB-02` | Leads and jumper endpoints have exclusive holes | `src/physical/placement.js` | `test/physical-core.test.js` |
| `BB-04` | Same-strip connectivity suppresses drawn jumpers | `src/physical/breadboard-auto-wire.js` | `test/physical-core.test.js`, `test/physical-automation.test.js` |
| `BB-09` | Pushbuttons use legal trench-straddling footprints | `src/core/component-geometry.js` | `test/component-geometry.test.js` |
| `BB-10` | Stable holes expose exclusive derived occupancy | `src/physical/placement.js`, `src/editor/interaction-controller.js` | `test/physical-core.test.js` |
| `BB-11` | Resistors support compact variable-span and upright physical variants | `src/core/component-geometry.js`, `src/components/circuit-canvas.js` | `test/physical-core.test.js` |
| `CL-02` | Non-board pins escape before turning | `src/physical/routing.js` | `test/physical-automation.test.js` |
| `CL-03` | Header wires fan into distinct lanes | `src/physical/routing.js` | `test/physical-automation.test.js` |
| `CL-08` | Route-only operations preserve existing semantic nets | `src/physical/routing.js` | `test/physical-interaction.test.js` |
| `CL-09` | Unrelated automatic wires route around breadboard bodies | `src/physical/routing.js` | `test/physical-core.test.js` |
| `CL-10` | Ortho/Free shapes only new hand-drawn wires | `src/editor/interaction-controller.js`, `src/physical/wire-edit.js`, `src/physical/circuit-store.js` | `test/breadboard-arrange.test.js`, `test/physical-interaction.test.js` |
| `VAL-01` | Validation is read-only | `src/physical/validation.js` | `test/engine-rules.test.js` |
| `VAL-04` | Logical checks report shorts, current, voltage, coil-driver, LED polarity/current, pin capability, serial, duplicate-pin, supply and floating-pin findings on the live project | `src/physical/electrical-validation.js`, `src/physical/validation.js` | `test/physical-electrical-validation.test.js` |
| `VAL-05` | Breadboard legality produces validation findings | `src/physical/validation.js` | `test/physical-core.test.js`, `test/physical-electrical-validation.test.js` |
| `VAL-06` | Shared I2C buses and pull resistors are not duplicate pin use; clashing I2C addresses are | `src/physical/electrical-validation.js` | `test/physical-electrical-validation.test.js` |
| `VAL-08` | Exact controller-pin mutations enforce metadata capabilities transactionally | `src/core/pin-capabilities.js`, `src/ai/circuit-change.js` | `test/ai-circuit-change.test.js` |
| `VAL-09` | Planned-wire errors name the part that lost its wire, once | `src/physical/validation.js` | `test/wire-plan.test.js` |
| `INT-03` | Mounted edits rebuild atomically or roll back | `src/editor/interaction-controller.js`, `src/physical/commands.js` | `test/physical-interaction.test.js` |
| `INT-06` | Deleting a part keeps the shared wires other parts need | `src/physical/wire-plan.js`, `src/physical/commands.js` | `test/wire-plan.test.js` |
| `INT-07` | The wiring plan follows a part pin the user rewires to another controller pin | `src/physical/wire-plan.js`, `src/physical/commands.js` | `test/wire-plan.test.js` |
<!-- engine-contract:end -->

## Known contract drift

These are not accepted exceptions. They are visible work items. Removing a row requires a regression test proving the corresponding rule.

| Gap | Current drift | Contract to satisfy |
| --- | --- | --- |
| `GAP-07` | Browser acceptance is manual; pointer, zoom and final rendered geometry are not in automated CI. | Add browser fixtures for the primary mixed circuit and interaction rollback. |
| `GAP-10` | Live Auto Layout (`src/physical/automation.js`) fails when a scene does not fit the current breadboard; proven capacity alternatives (add a board, replace with a larger one) existed only in the removed schema-v2 planner. | `CAP-02`: offer only alternatives proven by a complete legal plan, from the live engine. |
| `GAP-11` | The schema-v2 engine was removed (2026-10-11) because the app no longer loaded it. These rules were proven only there and have no live regression evidence yet: `BB-05` (one rail feeder, unique branches), `BB-07` (jumper gender), `CAP-01` and `CAP-02` (proven capacity and recovery alternatives), `CL-05` (breadboard-local jumper routes) and `INT-01` (click cannot move parts). | Implement each rule in `src/physical/` with a regression test and restore its registry row. |

## Change protocol

Every engine change must follow this sequence:

1. Name the affected rule IDs in the change description. Add a new ID if no rule covers the behavior.
2. Add the smallest failing pure-planner fixture first. For command boundaries, also add a store-level integration fixture.
3. Fingerprint state layers before and after the command. Assert that forbidden columns in the command mutation table are unchanged.
4. Implement in the owning layer: pure decisions in `src/core` or `src/physical`, store transactions and history in `src/physical/circuit-store.js` and `src/physical/commands.js`, presentation in components.
5. Add structured diagnostics for any new failure mode. Do not parse user-facing strings in engine logic.
6. Update the traceability registry. The next `npm run dev`, `npm test` or `npm run build` synchronizes the generated engine-flow document. If behavior is temporarily incomplete, add a numbered drift row instead of weakening the rule.
7. Run `npm test`, `npm run build` and `git diff --check`. Run the primary browser fixture for changes affecting geometry or interaction.

A rule may be changed only with an explicit design decision, updated tests and a contract-version note. A rule must not be deleted merely to make a regression pass.

### Version notes

- **1.5 (2026-12-27).** Added `INT-06`, `INT-07` and `VAL-09` after a review of the "missing some of its planned wires" error: deleting a part used to take other parts' shared 5V and GND wires with it, redrawing a wire onto another valid pin kept the error until Auto Wire ran again, and the error named the first pin in the net instead of the part that lost its wire.
- **1.4 (2026-12-23).** `CL-10` narrowed after user feedback: Ortho/Free shapes only new hand-drawn wires, automatic routes are always right-angled, and switching leaves every existing wire as it is.
- **1.3 (2026-12-23).** Circuits in line are left as built (`AW-15`), analog pins carry a digital signal on request (`AW-14`), and `VAL-04` also covers DC motors, display segments and shared I2C pins.
- **1.2 (2026-12-22).** After user testing, Auto Layout arranges parts plugged into the breadboard instead of only moving the board (`AL-04` rewritten, `AL-09` added). Auto Wire reuses the student's own parts and wires and plugs in the resistors it adds (`AW-11` to `AW-13`, `AL-08` widened). New parts get room (`AL-10`) and automatic wires follow the Ortho/Free switch (`CL-10`).

## Primary acceptance fixture

The canonical mixed fixture is Arduino Uno plus LED and generated resistor, pushbutton, DHT22 and another powered output/input where useful. It passes only when:

- all logical endpoints belong to the intended nets;
- required helpers appear exactly once;
- mounted pins align with actual holes at one uniform scale;
- the pushbutton legally straddles the trench;
- no hole, terminal group or component body is illegally shared;
- each used supply rail has one feeder and unique branch holes;
- direct connections remain direct where the board adds no value;
- header fanout is distinct and jumpers are short, orthogonal and body-clear;
- Auto Wire moves nothing;
- Auto Layout preserves locks and commits one complete scene;
- Clean changes route geometry only;
- Validation reports no false power/ground short or disconnected required net;
- insufficient capacity returns verified add/replace options without partial mutation;
- repeating any command is deterministic and does not duplicate helpers.
- two different controllers retain independent component ownership, pin budgets, supply domains and non-overlapping layout clusters.

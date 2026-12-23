# Identifying the SlideTag board and establishing a recovery path

**No documented, independent hardware recovery procedure for this retail tag was established.** The strongest public hardware lead is the internal photo exhibit for RETO’s FCC filing. OnMicro OM6626 is a plausible part to check against the photos. The chip and PCB revision remain unconfirmed. This review used public records and the supplied update packages, without accessing a tag.

## Match the product before matching the chip

| Identifier | Source | What it establishes |
| --- | --- | --- |
| `2BXNB-STK01` | [FCC filing index for RETO Production Limited](https://fccid.io/2BXNB-STK01) and [label exhibit 9796617](https://fccid.io/2BXNB-STK01/Label/ID-label-and-location-9796617) | A US filing for the KODAK SlideTag Keychain Photo Display and Tracker. Verify the actual unit’s markings before assuming this is its board. |
| `PDD-STK01` | Page 1 of [internal photos, FCC exhibit 9796619](https://fccid.io/pdf.php?id=9796619), report MTi260629001-0211. [FCC source](https://apps.fcc.gov/eas/GetApplicationAttachment.html?id=9796619) and [exhibit metadata](https://fccid.io/2BXNB-STK01/Internal-Photos/Internal-photos-9796619) | The lab’s model designation for its sample. The report text was accessible, but this review could not resolve the photos’ IC markings. The index lists the bill of materials and schematics as metadata only. |
| `EH_QD_XT_T015D004_6_V5.0.0_R30` | Supplied 1.0.30 application binary at file offsets `0x3eb04` and `0x4e374` | Firmware target and release. The exact mapping of `T015D004` and `_6` to retail PCB revisions is unknown. |
| `MS01`, `EH-TEST-FF`, `OM_GFP_DEMO` | Project observations and the supplied application images | Bluetooth names or identifiers. None uniquely identifies the PCB or SoC. Support for a Nordic DFU service does not identify a Nordic chip. |

The public FCC record alone does not tie every retail SlideTag, regional SKU or hardware spin to T015D004. A firmware manifest should not infer a safe hardware match from one of these names alone.

## Why OM6626 is worth checking

The decompressed R27, R29 and R30 images show the following little-endian words. All offsets below are **file offsets**.

| Release | Initial stack candidate at `0x1000` | Reset vector at `0x1004` | Decimal 64,000,000 constant, first occurrence |
| --- | --- | --- | --- |
| R27 | `0x20012460` | `0x004040e1` | `0x1b91c` |
| R29 | `0x200124c0` | `0x004040e1` | `0x1bdcc` |
| R30 | `0x200124e0` | `0x004040e1` | `0x1bfcc` |

Each image also contains a 32,000,000 constant immediately before that 64,000,000 constant. R30 includes `OM_GFP_DEMO` at `0x34eec`, `ehong_malloc` at `0x66709` and `eh_ext_flash_hwspi.c` at `0x67910`. The last two suggest Ehong software and a separate flash interface. They do not identify its capacity or which data it holds.

[OnMicro’s OM6626 page](https://www.onmicro.com.cn/WirelessConnectivitySoC-BLE/406.html) lists a Cortex-M4 with 80 KB SRAM, a 32 MHz crystal option and a maximum clock of 64 MHz. Assuming SRAM starts at `0x20000000`, the R30 stack candidate falls about 73 KiB above that base. Those observations fit OM6626, but a stack position gives no upper bound on RAM, and constants alone cannot establish a running clock. [SEGGER’s OM6x reference](https://kb.segger.com/OnMicro_OM6x) lists the same user application base for OM6256, OM6626, OM6627 and OM6629. None of the three binaries contains a literal `OM66`, `OM62`, `STK01` or `PDD-STK` ASCII match. A family resemblance is insufficient to choose a programmer target.

The [stock compatibility check](boot-layout.md#transfer-and-validation) supplies another clue. All three DAT and BIN pairs contain the word `0x6626a100`. This is consistent with the OM6626 hypothesis. Its meaning beyond firmware compatibility remains unconfirmed.

## Recovery decisions

| Situation | Supported next step | What remains unknown |
| --- | --- | --- |
| Display firmware still boots | Verify its advertised version, then use the normal vendor update flow if needed. Preserve original media and settings first. | Acceptance of an older image and compatibility across board revisions. |
| DFU service still appears | Preserve the transfer report and original package. Follow the [interruption guide](recovery.md) and use vendor support if the state is ambiguous. | Whether another update can start independently of a working application and whether rollback exists. |
| Tracking or pairing problem | Follow [RETO’s support guidance](https://www.kodak.retopro.co/pages/support?view=slide-tag-cs) for that symptom. | RETO’s ownership reset instructions provide no evidence of restoring firmware. A reset can discard pairing state. |
| No functional display service or DFU after normal wake, with no transfer underway | Stop experimental writes and request RETO’s service or replacement process. Report model, target and prior versions, symptoms and last confirmed transfer state privately. | No verified boot ROM entry, recovery connector, board-specific service image or independent restoration process was found. |

[OnMicro documents SEGGER tooling for selected OM662X parts](https://www.onmicro.com.cn/rdzx/823.html). A tool’s chip support cannot establish what the retail board exposes or permits. SEGGER warns that factory calibration locations vary across this family. A guessed flat-image destination could damage calibration. Do not treat the 4 KiB package prefix as a physical memory map, erase a device to identify it or use an OTA ZIP as a full-board restore image.

## Non-destructive checks that would change the conclusion

1. Compare the actual device’s exterior markings and packaging with the FCC label and [external photos](https://fccid.io/2BXNB-STK01/External-Photos/External-photos-9796618). Keep serial numbers and pairing codes private. Leave the case intact.
2. Inspect the original three-page internal-photo PDF at native resolution. Record a legible chip logo, complete top mark, PCB silkscreen and revision if present. Match the package code against the manufacturer’s marking guide. A dark or unreadable chip is an unknown. The [exhibit metadata](https://fccid.io/2BXNB-STK01/Internal-Photos/Internal-photos-9796619) gives SHA-256 `1e9a215a70263c4b5ae3fb25a51250f468a556899d2ff6cb5df9c6c56b443529` for the original PDF.
3. Ask RETO for the T015D004 board cross-reference, chip and flash part numbers, an authorized standalone recovery procedure, provisioning-preservation requirements, supported rollback policy and a matching service image. Ask whether recovery remains reachable with a damaged application and how to tell recovery from a pairing reset.
4. Before calling custom firmware reversible, demonstrate a vendor-supported return to stock on a spare unit of the same revision. Check the display, button, battery reporting, normal sound, tracker enrollment, unwanted-tracking alerts and physical disablement. See [preservation](preservation.md) and [firmware feasibility](custom-firmware.md).

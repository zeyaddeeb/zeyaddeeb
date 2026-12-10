# Raspberry Pi 5 (BCM2712 + RP1): sourced hardware facts for a bare-metal emulator

Compiled 2026-12-10. Every fact has a source. Anything I could not pin to a primary source is marked **UNCONFIRMED**. All of those are collected at the end.

## Conventions

- CPU physical addresses use the form `0x10_7d00_1000` (40-bit). RP1-internal addresses are the 32-bit values from the RP1 datasheet (for example `0x4003_0000`).
- RP1 datasheet page numbers are the **printed** page numbers in the footer. The PDF page index is one higher.
- Line numbers refer to the exact commits below.

| Repo / document | Revision used |
|---|---|
| raspberrypi/linux, branch `rpi-6.18.y` (default branch) | `7e257d16dc8d2e5e9816852921b95f2d70df730f` |
| raspberrypi/arm-trusted-firmware, branch `bcm2712` | `3b8ca2728e9869e2a299104766c42cad3310ea01` (2026-12-02) |
| raspberrypi/arm-trusted-firmware, branch `master` (for `docs/plat/rpi5.rst`) | `332b62e0443b004287d2cfc032a70bba6fb86f35` |
| raspberrypi/documentation, `master` | `743d086def0d86e651ec1db7666ba1e4fdcd0ce1` |
| raspberrypi/rpi-eeprom, `master` | `47a606a66c49b27ab0b2e0eeb94b83af7c2dfb0b` |
| raspberrypi/utils, `master` | `5c4dd6550911b84b9c58524ac1f082e1c506f0d1` |
| rsta2/circle, `master` | `20bc3101116de089a9a6deb6d5d909725cbf26be` |
| RP1 peripherals datasheet | https://datasheets.raspberrypi.com/rp1/rp1-peripherals.pdf, build-date 2023-11-07, build-version `b9b6f74-clean`, 93 pages |
| Pi 5 mechanical drawing | https://datasheets.raspberrypi.com/rpi5/raspberry-pi-5-mechanical-drawing.pdf (PDF created 2023-10-09) |
| Pi 5 product brief | https://datasheets.raspberrypi.com/rpi5/raspberry-pi-5-product-brief.pdf ("Published November 2026") |

Local copies of the downloaded data are in `/private/tmp/claude-501/s/759930792001/scratchpad/pi-research/` (`dl/`, `pdf/`, `step/`, `arm/`).

---

## 1. Boot state handed to a bare-metal kernel

### 1.1 Kernel file name

- **Value:** the firmware loads `kernel_2712.img`. If that file is missing, it falls back to `kernel8.img`. You can override the name with `kernel=`.
- **Source:** raspberrypi/documentation `documentation/asciidoc/computers/config_txt/boot.adoc` L24 (https://www.raspberrypi.com/documentation/computers/config_txt.html#kernel)
  > "The Raspberry Pi 5, 500, 500+, and Compute Module 5 firmware defaults to loading `kernel_2712.img` because this image contains optimisations specific to those models (for example, 16K page-size). If this file is not present, then the common 64-bit kernel (`kernel8.img`) will be loaded instead."
- **Pi 5 is 64-bit only:** `boot.adoc` L55:
  > "Flagship models since Raspberry Pi 5, Compute Modules since CM5, and Keyboard models since Raspberry Pi 500 _only_ support the 64-bit kernel. Models that only support a 64-bit kernel ignore this flag."

### 1.2 Default load address of the 64-bit kernel image

- **Value:** `0x200000` by default. `kernel_address=` changes it.
- **Generic documentation:** `documentation/asciidoc/computers/legacy_config_txt/boot.adoc` L40. This page is not Pi 5 specific; it sits under "legacy" options that the docs say "can still be of benefit to you if you're doing bare-metal development".
  > "`kernel_address` is the memory address to which the kernel image should be loaded. By default, 32-bit kernels are loaded to address `0x8000`, and 64-bit kernels to address `0x200000`. If `kernel_old` is set, kernels are loaded to the address `0x0`."
- **BCM2712 firmware log (CM5, same BCM2712 firmware family):** https://github.com/raspberrypi/rpi-eeprom/issues/672 (2025-02-27), issue body log:
  > "Loading 'kernel_2712.img' to 0x00000000 offset 0x200000"
- **The same line on a Pi 5:** https://forums.raspberrypi.com/viewtopic.php?t=393990 (user keep-beyond, 2025-11-22), plus a reply from cleverca22 (not marked as Raspberry Pi staff):
  > "kernel_2712.img is loaded to 0x200000, but kernel_address= in config.txt can alter it"
- **Headerless images (relevant to a raw Rust binary):** rpi-eeprom `firmware-2712/release-notes.md` L422-424, release "2026-06-17: rpi-fw-crypto fine-grained locking":
  > "ARM64 kernels include a load address in the header, but others don't. For those cases, treat an explicit kernel_address setting as gospel, potentially avoiding an unnecessary relocation."
- **Trusted Firmware-A (TF-A) Pi 5 documentation:** raspberrypi/arm-trusted-firmware `docs/plat/rpi5.rst` (master). The same file exists upstream at https://github.com/ARM-software/arm-trusted-firmware/blob/master/docs/plat/rpi5.rst
  > "Kernel and DTB load addresses are also chosen by the VPU and can be changed with `kernel_address=` and `device_tree_address=` in config.txt."
- **What a working bare-metal project does:** rsta2/circle `boot/config64.txt` L12-13 sets `arm_64bit=1` and `kernel_address=0x80000`, and L39-40 sets `[pi5]` `kernel=kernel_2712.img`. `Rules.mk` L123 is `LOADADDR = 0x80000`, the load address for every AARCH=64 build, including RASPPI=5, which produces `kernel_2712` (L115-118).
- **Recommendation for the emulator:** put `kernel_address=` in the emulated config.txt and link the Rust image there. Circle's 0x80000 starts exactly where the TF-A reservation (0x0-0x80000) ends.
- **UNCONFIRMED:** where the Pi 5 firmware loads a headerless image when `kernel_address` is not given.

### 1.3 config.txt keys that matter for bare metal

All from `documentation/asciidoc/computers/config_txt/boot.adoc` unless noted otherwise.

| Key | Effect | Quote and line |
|---|---|---|
| `kernel=` | File name of the image | L20-24 (see 1.1) |
| `kernel_address=` | Load address | legacy_config_txt/boot.adoc L40; rpi5.rst |
| `device_tree_address=` | DTB load address | `documentation/asciidoc/computers/configuration/reference.adoc` L1402: "This is used to override the address where the firmware loads the device tree (not dt-blob). By default the firmware will choose a suitable place." |
| `device_tree=` (empty) | Disables DT loading | `configuration/reference.adoc` L1370-1377: "For bare metal and other OSs, DT usage can be disabled by adding: `device_tree=`". UNCONFIRMED whether this works on Pi 5, because of `os_check` below |
| `os_check=0` | Disables the Pi 5 DT compatibility check | L307-310: "On Raspberry Pi 5 the firmware automatically checks for a compatible Device Tree file before attempting to boot from the current partition... To disable this check (for example, for bare-metal development), set `os_check=0` in config.txt". Default `1` |
| `armstub=` | Replaces the Arm stub (the default is TF-A BL31) | L57-61: "The default Arm stub is stored in firmware and is selected automatically..." rpi5.rst: "append `armstub=bl31.bin` to config.txt, or just rename the file to `armstub8-2712.bin`" |
| `pciex4_reset=0` | Leaves the RP1 PCIe link as the bootloader set it up | L177-184 (see 1.8) |
| `enable_rp1_uart=1` | The firmware initialises RP1 UART0 (GPIO 14/15) at 115200 and does not reset RP1 | L167-175: "When set to `1`, firmware initialises RP1 UART0 to 115200 bps and doesn't reset RP1 before starting the OS (separately configurable using `pciex4_reset=1`). This makes it easier to get UART output on the 40-pin header in early boot-code, for instance during bare-metal debug." |
| `uart_2ndstage=1` | Firmware debug logging on the UART | L191-198 |
| `start_file`, `fixup_file`, `arm_64bit` | Ignored on Pi 5 | L14: "These devices ignore the `start*.elf` and `fixup*.dat` files in the boot partition, and ignore the `start_file` and `fixup_file` options in `config.txt`." |
| (file must exist) | `config.txt` marks the partition bootable | L137: "Raspberry Pi 5 requires a `config.txt` file to be present to indicate that the partition is bootable." |
| `initial_turbo` | CPU clock at kernel entry | rpi-eeprom release notes L490-503 (release "2026-04-30: 2712: arm_boot: Enable turbo clocks before loading the kernel"): "...the default for intial_turbo was changed so that the kernel is started with turbo-clocks unless disabled via config.txt." Circle's config64.txt sets `initial_turbo=0` |

Circle's Pi 5 README (`boot/README`, section "RASPBERRY PI 5") lists the files a bare-metal Pi 5 SD card needs: `bcm2712-rpi-5-b.dtb`, `overlays/bcm2712d0.dtbo`, `config.txt`, plus `kernel*.img`. Circle ships a DTB and does not use `os_check=0`.

### 1.4 Trusted Firmware-A BL31 is resident at EL3, at physical 0x0-0x80000

- **The firmware embeds BL31 and uses it unless `armstub8-2712.bin` is present.** BCM2712 boot log (rpi-eeprom issue #672):
  > "BMD "armstub8-2712.bin" not found" ... "NOTICE:  BL31: v2.6(release):v2.6-240-gfc45bc492"
  
  The hash `fc45bc492` matches commit `fc45bc492d` ("rpi5: Minimise direct stream to cache on store settings", 2024-09-18) on the `bcm2712` branch of raspberrypi/arm-trusted-firmware.
- **A Raspberry Pi engineer points to the same source:** https://forums.raspberrypi.com/viewtopic.php?p=2387030. User dom, ranked "Raspberry Pi Engineer & Forum Moderator", 2026-09-02: "This is where pi5 stubs are built from", linking raspberrypi/arm-trusted-firmware, branch bcm2712.
- **rpi-eeprom release notes:** L1140 "Recreate internal bl31 stub from clean git tree to fix dirty commit message." L1208 "armstubs: 2712: Rebuild with updated max-power throttle and direct stream settings".
- **Memory layout:** `plat/rpi/rpi5/include/platform_def.h` (bcm2712 branch)
  - L106-110: `PLAT_MAX_BL31_SIZE 0x80000`, `BL31_BASE 0x1000`, `BL31_LIMIT 0x80000`.
  - L118-119: `PLAT_PHY_ADDR_SPACE_SIZE (1 << 38)`.
- **Stub header in the first page:** `plat/rpi/rpi5/aarch64/armstub8_header.S` L20-29 and L36:
  - `.org 0xf0`: `stub_magic` holds `0x5afe570b` at 0xf0.
  - `stub_version` at 0xf4.
  - `dtb_ptr32` at 0xf8.
  - `kernel_entry32` at 0xfc.
  - `.org 0x1000` (BL31 starts at 0x1000).
  - Comment: "The GPU firmware ... will then write the load address of the kernel image and the DT after the header magic in RAM".
- **Device tree reservation:** raspberrypi/linux `arch/arm64/boot/dts/broadcom/bcm2712.dtsi` L183-186: `atf@0 { reg = <0x0 0x0 0x0 0x80000>; no-map; };`
- **Security caveat:** rpi5.rst: "This port isn't secure. All of the memory used is DRAM, which is available from both the Non-secure and Secure worlds."
- **Boot mode:** `plat/rpi/rpi5/platform.mk` L35-39:
  > "For now we only support BL31, using the kernel loaded by the GPU firmware."

  It sets `RESET_TO_BL31 := 1` and `COLD_BOOT_SINGLE_CPU := 0`, with the comment "All CPUs enter armstub8.bin."

### 1.5 Exception level at entry: EL2 (EL2h, DAIF masked)

- `plat/rpi/rpi5/rpi5_private.c` L46 (bcm2712 branch): `return SPSR_64(MODE_EL2, MODE_SP_ELX, DISABLE_ALL_EXCEPTIONS);` This is the SPSR used for the BL33 (kernel) entry in `rpi5_bl31_setup.c` L162.
- rpi5.rst: "This port is a minimal BL31 implementation capable of booting 64-bit EL2 payloads such as Linux and EDK2."
- **Cross-check, Linux dmesg on a Pi 5:** https://archlinuxarm.org/forum/viewtopic.php?p=72221 (jernst, 2024-02-28):
  > "CPU: All CPU(s) started at EL2"
- **Circle agrees:** `lib/startup64.S` L77: `_start: /* normally entered from armstub8 in EL2 after boot */`. Circle then drops to EL1 itself.
- **UNCONFIRMED:** the exact SCTLR_EL2, HCR_EL2 and MMU/cache state at entry. TF-A sets these up generically; I did not trace that code.

### 1.6 Registers at entry

- **x0 = DTB physical address, x1 = x2 = x3 = 0.** `plat/rpi/rpi5/rpi5_bl31_setup.c` L165-177, under `RPI5_DIRECT_LINUX_BOOT`, which `platform.mk` L89 sets to 1:
  > "Linux expects the physical address of the device tree blob (DTB) in x0, while x1-x3 are reserved for future use and must be 0."
  
  The code: `bl33_image_ep_info.args.arg0 = rpi5_get_dtb_address(); arg1 = arg2 = arg3 = 0`.
- **Entry PC:** `rpi5_bl31_setup.c` L71-83. The PC is `kernel_entry32` as written by the firmware. If the stub magic was not cleared, BL31 falls back to 0x80000 and prints "Stub magic failure, using default kernel address 0x80000". `dtb_ptr32` and `kernel_entry32` are 32-bit fields, so both addresses are below 4 GiB.
- **UNCONFIRMED:** the contents of the other general-purpose registers, and SP_EL2.
- **UNCONFIRMED:** the final DTB address the firmware chooses. The CM5 log shows "Loading 'bcm2712-rpi-cm5-cm5io.dtb' to 0x00000000 offset 0x100", which looks like a staging step; the final pointer arrives in x0.

### 1.7 Secondary cores: parked in BL31, released with PSCI CPU_ON over SMC (no spin table)

- **Device tree:** `bcm2712.dtsi` L62-66, cpu@0 to cpu@3:
  - `enable-method = "psci"`
  - `reg = <0x000>`, `<0x100>`, `<0x200>`, `<0x300>`, so the core number is in MPIDR Aff1.
  
  L173-176: `psci { method = "smc"; compatible = "arm,psci-1.0", "arm,psci-0.2"; };`
- **Linux on a Pi 5 (same archlinuxarm post):**
  > "psci: PSCIv1.1 detected in firmware.", "psci: Using standard PSCI v0.2 function IDs", "psci: SMC Calling Convention v1.2", "smp: Brought up 1 node, 4 CPUs"
- **Holding pen inside BL31:** `platform_def.h` L64-98.
  - Trusted mailbox entrypoint at `0x100` (8 bytes).
  - Per-core hold entries at `0x108 + 8*core` (`0x108`, `0x110`, `0x118`, `0x120`).
  - States: `WAIT=0`, `GO=1`, `BSP_OFF=2`, `PWRDN=3`, `PWRDN_ACK=4`.
  - `RPI5_ARM_TIMER64` at `0x140` (L92).
  
  `aarch64/plat_helpers.S` L83-120: secondaries store WAIT and then loop on `wfe` (`poll_mailbox`). `plat_rpi5_calc_core_pos` (L52-56) takes the core index from MPIDR bits [15:8].
- **CPU_ON implementation:** `rpi5_pm.c` L158-175 `rpi5_pwr_domain_on`: `mmio_write_64(hold_base, PLAT_RPI3_TM_HOLD_STATE_GO); dsb(); isb(); sev();`.
- **No spin table:** the spin-table `/memreserve/` handling in `rpi5_bl31_setup.c` (L212-302) is compiled out with `#if 0`, and the DT has no `cpu-release-addr`.
- **How bare-metal code starts a core (circle `lib/multicore.cpp` L143-170 (`smc #0` at L160, `0xC4000003UL` at L165)):** `smc #0` with
  - `x0 = 0xC4000003` (CPU_ON, SMC64)
  - `x1 = core << 8` (MPIDR)
  - `x2 = entry`
  - `x3 = context`
  
  Circle's code comment cites "ARM Power State Coordination Interface (DEN 0022D, section 5.1.4)". Circle `lib/startup64.S` L105-106 for RASPPI>=5: `lsr x2, x2, #8 /* CPU ID is in Aff1 in Cortex-A76 */`.
- I did not fetch the PSCI specification itself; the function ID above comes from circle's code.

### 1.8 `pciex4_reset=0`: what it does and why bare metal needs it

- **Documentation:** `config_txt/boot.adoc` L177-184:
  > "By default, the PCIe x4 controller used by `RP1` is reset before starting the operating system. If this parameter is set to `0` then the reset is disabled allowing operating system or bare metal code to inherit the PCIe configuration setup from the bootloader." Default: `1`.
- **Release notes:** rpi-eeprom `firmware-2712/release-notes.md`
  - L1411, release 2023-10-18:
    > "Adding pciex4_reset=0 to config.txt will leave RP1 PCIe enabled when ARM stage is started."
  - L1245-1248, release 2024-07-30:
    > "Add enable_rp1_uart=1 to config.txt to initialise RP1 UART0 immediately prior to starting the ARMs get earlycon on 40-pin header (pins 14,15) Also requires pciex4_reset=0 in config.txt, and earlycon=pl011,0x1f00030000,115200n8 in cmdline.txt"
- **Default boot resets both PCIe controllers just before the OS starts.** rpi-eeprom issue #672 log lines 130-135:
  > "PCI1 reset", "PCI2 reset", ... "Starting OS 5885 ms"
- **Why bare metal needs it:** every 40-pin GPIO, UART0 to UART5, PWM, SPI, I2C and Ethernet sits in RP1 behind the BCM2712 `pcie2` x4 controller (`bcm2712-rpi-5-b.dts` L131-135: `rp1_target: &pcie2`). If the firmware resets that controller, a bare-metal program must bring up the PCIe root complex and assign RP1's BARs itself before any RP1 register access. With `pciex4_reset=0`, the bootloader's link and BAR setup survive, so RP1 is reachable at CPU `0x1f_0000_0000 + (RP1 address − 0x4000_0000)` (see 2.2). The 2024-07-30 earlycon address `0x1f00030000` (RP1 `uart0` at `0x4003_0000`) shows this mapping under the firmware's PCIe setup.
- **Observation, not a primary statement:** circle does not set `pciex4_reset=0` in its `config64.txt`. It carries its own PCIe host bridge driver (`lib/bcmpciehostbridge.cpp`). Third-party bare-metal projects that do set it include SerenityOS `Kernel/Arch/aarch64/PlatformInit/RaspberryPi.cpp` ("we could set "pciex4_reset=0" in config.txt to keep the PCIe root complex initialized") and RedactedOS `config.txt`.
- **UNCONFIRMED:** the exact RP1 state left by `pciex4_reset=0` without `enable_rp1_uart=1`: GPIO 14/15 FUNCSEL, the UART0 enable bit, and RP1 clocks.

### 1.9 Arm generic timer setup by BL31

- **TF-A writes CNTFRQ_EL0:** `lib/psci/psci_setup.c` L289 (raspberrypi/arm-trusted-firmware bcm2712): `write_cntfrq_el0(plat_get_syscnt_freq2());`. `rpi5_private.c` L130 returns `SYS_COUNTER_FREQ_IN_TICKS`, which is `ULL(54000000)` (`platform_def.h` L139). Value in section 2.4.
- **Local timer setup:** `rpi5_timer_init` (`rpi5_bl31_setup.c` L113-130) writes
  - `LOCAL_CONTROL` (`0x10_7c28_0000`) = 0
  - `LOCAL_PRESCALER` (`0x10_7c28_0008`) = `0x80000000`
  - the 64-bit counter through `0x10_7c28_001c` (LS) and `0x10_7c28_0020` (MS)
  
  Addresses are from `rpi_hw.h` L100-103. Its comment "Bit 8 clear: Timer source is 19.2MHz crystal" conflicts with the 54 MHz value and looks copied from the Pi 4 port; the authoritative value is 54 MHz (see 2.4).

---

## 2. Physical address map seen by the Arm cores

### 2.1 BCM2712 blocks

The SoC peripheral bus maps child address X to CPU `0x10_0000_0000 + X`: `bcm2712.dtsi` L197-199, `soc@107c000000 { ranges = <0x00000000 0x10 0x00000000 0x80000000>; }`. TF-A `rpi_hw.h` L16-17: `RPI_IO_BASE 0x107c000000`, `RPI_IO_SIZE 0x04000000`. Circle `include/circle/bcm2835.h`: `ARM_IO_BASE 0x107C000000UL` for RASPPI 5.

| Block | CPU physical | Notes | Source |
|---|---|---|---|
| DRAM | from `0x0` | Size is filled in by the bootloader. `0x0`-`0x80000` is reserved for TF-A | `bcm2712-rpi-5-b.dts` L17-21 ("Will be filled by the bootloader"); `bcm2712.dtsi` L183-186 |
| System timer | `0x10_7c00_3000` (size 0x1000) | `brcm,bcm2835-system-timer`, `clock-frequency = <1000000>`, GIC SPI 64-67 | `bcm2712.dtsi` L227-235 |
| VideoCore mailbox | `0x10_7c01_3880` (0x40) | `brcm,bcm2835-mbox`, SPI 33 | `bcm2712.dtsi` L237-242; TF-A `rpi_hw.h` L22 |
| Arm local control | `0x10_7c28_0000` | Prescaler at +0x8, timer LS +0x1c, MS +0x20 | TF-A `rpi_hw.h` L100-103 |
| **UART10 (debug UART)** | **`0x10_7d00_1000`** (0x200) | `arm,pl011`, periphid `0x00341011`, SPI 121 (C1 stepping) or **SPI 120 on D0** | `bcm2712.dtsi` L244-252; `bcm2712d0-rpi-5-b.dts` `&uart10 { interrupts = <GIC_SPI 120 ...> }`; TF-A `rpi_hw.h` L82-83 (`RPI_IO_BASE + 0x01001000`); circle `lib/serial.cpp` (`ARM_IO_BASE + 0x1001000`) |
| PM / watchdog | `0x10_7d20_0000` | RSTC +0x1c, RSTS +0x20, WDOG +0x24, password `0x5A000000` | `bcm2712.dtsi` L254-261; TF-A `rpi_hw.h` L43-52 |
| Hardware RNG | `0x10_7d20_8000` | | TF-A `rpi_hw.h` L64-65 (`RPI_IO_BASE + 0x01208000`) |
| pinctrl (main) | `0x10_7d50_4100` | | `bcm2712.dtsi` L263-266 |
| GIO (main GPIO) | `0x10_7d50_8500` (0x40) | `brcmstb-gpio`, bank widths `<32 22>`; D0: `<32 4>` | `bcm2712.dtsi` L268-278; `bcm2712d0-rpi-5-b.dts` |
| pinctrl AON | `0x10_7d51_0700` | | `bcm2712.dtsi` L291-294 |
| **GIO_AON (AON GPIO)** | **`0x10_7d51_7c00`** (0x40) | Bank widths `<17 6>`; D0: `<15 6>`. Drives the ACT LED (section 4) | `bcm2712.dtsi` L304-314 |
| **GIC-400 distributor (GICD)** | **`0x10_7fff_9000`** (0x1000) | `arm,gic-400` | `bcm2712.dtsi` L331-342; TF-A `rpi_hw.h` L97 |
| **GIC-400 CPU interface (GICC)** | **`0x10_7fff_a000`** (0x2000) | | same; TF-A `rpi_hw.h` L98; circle `bcm2711.h` (`ARM_IO_BASE + 0x3FFA000`) |
| GICH / GICV | `0x10_7fff_c000` / `0x10_7fff_e000` (0x2000 each) | 3rd and 4th `reg` entries; GIC maintenance interrupt is PPI 9 | `bcm2712.dtsi` L333-340 |
| SD card host (sdio1) | `0x10_00ff_f000` | | `bcm2712.dtsi` L209-219 |
| PCIe0 / PCIe1 / PCIe2 regs | `0x10_0010_0000` / `0x10_0011_0000` / `0x10_0012_0000` | PCIe1 = x1 for the external FPC, PCIe2 = x4 to RP1. All have `max-link-speed = <2>` | `bcm2712.dtsi` L515-630 |
| MIP0 MSI controller | `0x10_0013_0000` | | `bcm2712.dtsi` L632-639 |
| V3D | `0x10_0200_0000` | | `bcm2712.dtsi` L650-661 |

**Arch timer PPIs:** `bcm2712.dtsi` L669-679 lists `GIC_PPI 13, 14, 11, 10`, all `IRQ_TYPE_LEVEL_LOW`. The `arm,armv8-timer` binding orders them "EL1 secure physical", "EL1 non-secure physical", "EL1 virtual", "EL2 physical" (torvalds/linux `Documentation/devicetree/bindings/timer/arm,arch_timer.yaml`). The resulting GIC INTIDs are:

| Timer | PPI | GIC INTID |
|---|---|---|
| Secure physical | 13 | 29 |
| Non-secure physical (CNTP) | 14 | 30 |
| Virtual (CNTV) | 11 | 27 |
| Hypervisor (CNTHP) | 10 | 26 |

**UART10 clock: UNCONFIRMED.**
- The DT gives `clk_uart` as a fixed 9,216,000 Hz ("uart-clock", `bcm2712.dtsi` L29-34).
- TF-A gives `RPI5_PL011_UART_CLOCK ULL(921600 * 16 * 3)//ULL(44452800)`, which is 44,236,800 Hz (`rpi_hw.h` L84). TF-A sets `PL011_INHERIT_SETUP := 1` (`platform.mk` L12), so it never programs the baud divisors.
- Debug output runs at 115200 8N1 (rpi5.rst; `eeprom-bootloader.adoc` L34).

**Other confirmations:**
- Board console: `bcm2712-rpi.dtsi` L123 `stdout-path = "serial10:115200n8"`.
- Debug connector: `bcm2712-rpi-5-b.dts` L212-217:
  > "The Debug UART, on Rpi5 it's on JST-SH 1.0mm 3-pin connector labeled "UART""
- Primary UART: `configuration/interfaces.adoc` L249:
  > "On Raspberry Pi 5, by default the primary UART is exposed through the dedicated debug header instead (`UART10`). This dedicated debug header is a three-pin header labelled `UART`."

### 2.2 RP1 as seen from the Arm cores

- **The RP1 link is PCIe 2.0 x4.** RP1 datasheet printed p.6, §2: "Primary connectivity to the AP is via a PCIe 2.0 X4 bus." The device tree agrees: `pcie2` has `num-lanes = <4>` and `max-link-speed = <2>` (`bcm2712.dtsi` L597, L596). (The Raspberry Pi PIOLib blog post says "4-lane PCIe Gen 3"; the datasheet and the DT both say Gen 2.)
- **Outbound window of pcie2:** `bcm2712.dtsi` L615-619:
  - CPU `0x1f_0000_0000` maps to PCIe `0x00_0000_0000`, size `0xfffffffc` (32-bit, non-prefetchable).
  - CPU `0x1c_0000_0000` maps to PCIe `0x04_0000_0000`, size 12 GiB (prefetchable).
- **The RP1 bus maps peripherals to PCIe 0:** `bcm2712-rpi-5-b.dts` L164-173:
  > "outbound access aimed at PCIe 0_00xxxxxx -> RP1 c0_40xxxxxx / This is the RP1 peripheral space"
  
  `ranges = <0xc0 0x40000000 0x02000000 0x00 0x00000000 0x00 0x00410000>`
- **RP1 datasheet** printed p.8, §2.3.1: "The AP accesses Peripherals and Shared SRAM over PCIe as offsets from the assigned base addresses in BAR1 and BAR2 respectively."
- **Linux on a Pi 5 assigns the BARs like this** (archlinuxarm forum post above):
  > "brcm-pcie 1000120000.pcie: MEM 0x1f00000000..0x1ffffffffb -> 0x0000000000"
  > "rp1 0000:01:00.0: bar1 len 0x400000, start 0x1f00000000, end 0x1f003fffff"
  > "pci 0000:01:00.0: BAR 2: assigned [mem 0x1f00400000-0x1f0040ffff]"
  > "rp1 0000:01:00.0: bar0 len 0x4000, start 0x1f00410000, end 0x1f00413fff"
  > "macb 1f00100000.ethernet eth0: Cadence GEM rev 0x00070109 at 0x1f00100000"
  > "rpi-gpiomem 1f000d0000.gpiomem: window base 0x1f000d0000 size 0x00030000"
  > "rp1 0000:01:00.0: chip_id 0x20001927"
- **pinctrl output from a Raspberry Pi engineer:** https://github.com/raspberrypi/rpi-eeprom/issues/672, comment by pelwell (COLLABORATOR), 2025-03-05:
  > "1f000d0000: rp1 (54 gpios)", "107d508500: brcmstb (36 gpios)", "107d517c00: brcmstb (38 gpios)", "107d504100: bcm2712d0 (0 gpios)", "107d510700: bcm2712d0_aon (0 gpios)"
- **Under the firmware's own PCIe setup (pciex4_reset=0):** earlycon address `0x1f00030000` (section 1.8).
- **Circle `include/circle/bcm2712.h`** L38-45 and L86-143:
  - `ARM_RP1_INTC 0x1F00108000`
  - `ARM_GPIO0_IO_BASE 0x1F000D0000`
  - `ARM_GPIO0_RIO_BASE 0x1F000E0000`
  - `ARM_GPIO0_PADS_BASE 0x1F000F0000`
  - `ARM_DMA_RP1_BASE 0x1F00188000`
  - `ARM_MACB_BASE 0x1F00100000`
  - `ARM_PWM0_BASE 0x1F00098000`
  - `ARM_SYSCFG_BASE 0x1F00008000`
  - `ARM_SRAM_BASE 0x1F00400000`
  - `ARM_PIO0_BASE 0x1F00178000`
  
  Circle `lib/serial.cpp` L152-159: RP1 UART0 to UART5 at `0x1F00030000` to `0x1F00044000`.

**Rule:** CPU address = `0x1f_0000_0000 + (RP1 address − 0x4000_0000)`, for RP1 addresses `0x4000_0000`-`0x403F_FFFF` (BAR1, 4 MiB). The 64 KiB shared SRAM is BAR2 at `0x1f_0040_0000`.

| RP1 block | RP1 address | CPU address |
|---|---|---|
| uart0 | `0x4003_0000` | `0x1f_0003_0000` |
| io_bank0 | `0x400d_0000` | `0x1f_000d_0000` |
| io_bank1 / io_bank2 | `0x400d_4000` / `0x400d_8000` | `0x1f_000d_4000` / `0x1f_000d_8000` |
| sys_rio0 | `0x400e_0000` | `0x1f_000e_0000` |
| sys_rio1 / sys_rio2 | `0x400e_4000` / `0x400e_8000` | `0x1f_000e_4000` / `0x1f_000e_8000` |
| pads_bank0 | `0x400f_0000` | `0x1f_000f_0000` |
| pads_bank1 / pads_bank2 | `0x400f_4000` / `0x400f_8000` | `0x1f_000f_4000` / `0x1f_000f_8000` |
| pio | `0x4017_8000` | `0x1f_0017_8000` |
| eth | `0x4010_0000` | `0x1f_0010_0000` |
| pcie (RP1 interrupt / MSI-X config) | `0x4010_8000` | `0x1f_0010_8000` |
| dma | `0x4018_8000` | `0x1f_0018_8000` |
| usbhost0 / usbhost1 | `0x4020_0000` / `0x4030_0000` | `0x1f_0020_0000` / `0x1f_0030_0000` |

### 2.3 System timer

The system timer is at `0x10_7c00_3000`, `brcm,bcm2835-system-timer`, `clock-frequency = <1000000>` (1 MHz), interrupts GIC SPI 64, 65, 66 and 67 (`bcm2712.dtsi` L227-235). Circle's `ARM_SYSTIMER_BASE` is `ARM_IO_BASE + 0x3000`, the same address. The register layout (CS +0x00, CLO +0x04, CHI +0x08, C0 to C3 at +0x0C to +0x18) is from circle `include/circle/bcm2835.h` L108-116.

### 2.4 Arm generic timer frequency: CNTFRQ_EL0 = 54,000,000 Hz

- TF-A `platform_def.h` L136-139: `SYS_COUNTER_FREQ_IN_TICKS ULL(54000000)`. `psci_setup.c` L289 writes it to CNTFRQ_EL0.
- Linux on a Pi 5 (archlinuxarm forum p=72221):
  > "arch_timer: cp15 timer(s) running at 54.00MHz (phys)."
- The board oscillator is 54 MHz: `bcm2712.dtsi` L15-20, `clk_osc` with `clock-frequency = <54000000>` and the comment "The oscillator is the root of the clock tree."

---

## 3. RP1 register layout (RP1 peripherals datasheet)

- **License:** datasheet colophon (PDF p.2):
  > "Copyright © 2023 Raspberry Pi Ltd. This documentation is licensed under a Creative Commons Attribution-NoDerivatives 4.0 International (CC BY-ND)."
  
  It also says: "Portions Copyright © 2019-2023 Synopsys, Inc.", "Portions Copyright © ... ARM Limited.", "Portions Copyright © 2004—2016 Cadence Design Systems, Inc." with "All rights reserved. Used with permission."
- **Site-wide statement:** https://www.raspberrypi.com/licensing/ says most PDF product documentation is "licensed under a Creative Commons Attribution-NoDerivatives 4.0 International (CC BY-ND) licence", while online documentation is CC BY-SA 4.0.
- **Practical note:** CC BY-ND allows verbatim quotation with attribution but not adapted versions. Facts such as register offsets are not themselves copyrightable, but reproduce the datasheet's tables and wording only verbatim and attributed.
- The raspberrypi/linux driver files cited below are GPL-2.0 (`pinctrl-rp1.c`). The Pi 5 DT sources are `(GPL-2.0 OR MIT)`.

### 3.1 RP1 address map

- **Table 1** (printed p.7-8, §2.2): processor 32-bit view versus system 40-bit view.
  - "0xC0.4000.0000 256k 0x4000.0000 Periphs (APB0) 16x16k" through APB5 at `0x4014_0000`.
  - "0xC0.4018.0000 64k 0x4018.0000 Periphs (AHB) 4x16k".
  - "0xC0.2000.0000 256k 0x2000.0000 Shared SRAM (64k)".
  - Note in the datasheet: "The processors have a 32-bit address view whereas the PCIe Host and other bus masters have a 40-bit address view."
- **Table 2** ("Peripheral Address Map", printed p.8-10, §2.3). Atomic access is Y or N as the datasheet gives it.

| Block | Address | Atomic | Block | Address | Atomic |
|---|---|---|---|---|---|
| sysinfo | 0x40000000 | Y | uart0 | 0x40030000 | **N** |
| syscfg | 0x40008000 | Y | uart1 | 0x40034000 | N |
| otp | 0x4000c000 | Y | uart2 | 0x40038000 | N |
| power | 0x40010000 | Y | uart3 | 0x4003c000 | N |
| resets | 0x40014000 | Y | uart4 | 0x40040000 | N |
| clocks_main | 0x40018000 | Y | uart5 | 0x40044000 | N |
| clocks_video | 0x4001c000 | Y | spi8 | 0x4004c000 | N |
| pll_sys | 0x40020000 | Y | spi0 to spi7 | 0x40050000 to 0x4006c000, step 0x4000 | N |
| pll_audio | 0x40024000 | Y | i2c0 to i2c6 | 0x40070000 to 0x40088000, step 0x4000 | N |
| pll_video | 0x40028000 | Y | audio_in / audio_out | 0x40090000 / 0x40094000 | Y |
| pwm0 / pwm1 | 0x40098000 / 0x4009c000 | Y | i2s0 / i2s1 / i2s2 | 0x400a0000 / 0x400a4000 / 0x400a8000 | N |
| timer | 0x400ac000 | Y | sdio0_cfg / sdio1_cfg | 0x400b0000 / 0x400b4000 | Y |
| busfabric_monitor | 0x400c0000 | Y | busfabric_axishim | 0x400c4000 | Y |
| adc | 0x400c8000 | Y | **io_bank0** | **0x400d0000** | Y |
| io_bank1 / io_bank2 | 0x400d4000 / 0x400d8000 | Y | **sys_rio0** | **0x400e0000** | Y |
| sys_rio1 / sys_rio2 | 0x400e4000 / 0x400e8000 | Y | **pads_bank0** | **0x400f0000** | Y |
| pads_bank1 / pads_bank2 | 0x400f4000 / 0x400f8000 | Y | pads_eth | 0x400fc000 | Y |
| eth / eth_cfg | 0x40100000 / 0x40104000 | N / Y | pcie | 0x40108000 | Y |
| mipi0_* | 0x40110000 to 0x40124000 | mixed | mipi1_* | 0x40128000 to 0x4013c000 | mixed |
| video_out_cfg / vec / dpi | 0x40140000 / 0x40144000 / 0x40148000 | Y | xosc | 0x40150000 | Y |
| watchdog | 0x40154000 | Y | dma_tick | 0x40158000 | Y |
| usbhost0_cfg / usbhost1_cfg | 0x40160000 / 0x40164000 | Y | rosc0 / rosc1 | 0x40168000 / 0x4016c000 | Y |
| vbusctrl | 0x40170000 | Y | ticks | 0x40174000 | Y |
| **pio** | **0x40178000** | Y | sdio0 / sdio1 | 0x40180000 / 0x40184000 (AHB) | N |
| dma | 0x40188000 (AHB) | N | usbhost0 / usbhost1 | 0x40200000 / 0x40300000 (AXI3) | N |
| exac | 0x40400000 (AXI3) | N | | | |

### 3.2 Atomic set, clear and XOR aliases

- **Datasheet §2.4** (printed p.11):
  > "Each peripheral register block with atomic access is allocated 4kB of address space, with registers accessed using one of four methods, selected by address decode.
  > • Addr + 0x0000 : normal read write access
  > • Addr + 0x1000 : atomic XOR on write, reads have no side-effects
  > • Addr + 0x2000 : atomic bitmask set on write, normal read access
  > • Addr + 0x3000 : atomic bitmask clear on write, normal read access"
  >
  > "Without this capability, read-modify-write cycles will incur twice the PCIe link round-trip latency."
  
  Atomic aliases exist only for blocks marked "Y" in Table 2; the UARTs are "N".
- **Linux:** `drivers/pinctrl/pinctrl-rp1.c` L43-46: `RP1_RW_OFFSET 0x0000`, `RP1_XOR_OFFSET 0x1000`, `RP1_SET_OFFSET 0x2000`, `RP1_CLR_OFFSET 0x3000`.

### 3.3 IO_BANK0 per-GPIO STATUS and CTRL

- **Layout:** datasheet Table 6 (printed p.18-20). `GPIOn_STATUS` is at `0x000 + 8*n` and `GPIOn_CTRL` at `0x004 + 8*n`, for n = 0..27. Then:
  - `0x100` INTR
  - `0x104` PROC0_INTE, `0x108` PROC0_INTF, `0x10c` PROC0_INTS
  - `0x110` PROC1_INTE, `0x114` PROC1_INTF, `0x118` PROC1_INTS
  - `0x11c` PCIE_INTE, `0x120` PCIE_INTF, `0x124` PCIE_INTS

**GPIOn_STATUS** (datasheet Table 7, printed p.20-21; all fields RO, reset 0):

| Bits | Field | Description |
|---|---|---|
| 29 | IRQTOPROC | Interrupt to processors after mask and override |
| 28 | IRQCOMBINED | Interrupt to processors after masking |
| 27 | EVENT_DB_LEVEL_HIGH | Debounced input pin is high |
| 26 | EVENT_DB_LEVEL_LOW | Debounced input pin is low |
| 25 | EVENT_F_EDGE_HIGH | Filtered rising edge seen |
| 24 | EVENT_F_EDGE_LOW | Filtered falling edge seen |
| 23 | EVENT_LEVEL_HIGH | Input pin is high |
| 22 | EVENT_LEVEL_LOW | Input pin is low |
| 21 | EVENT_EDGE_HIGH | Rising edge seen |
| 20 | EVENT_EDGE_LOW | Falling edge seen |
| 19 | INTOPERI | Input to peripheral after filtering and override |
| 18 | INFILTERED | Input after filtering, before override |
| 17 | INFROMPAD | Input from pad, before filtering and override |
| 16 | INISDIRECT | Input goes directly to the selected peripheral |
| 13 | OETOPAD | Output enable to pad after override |
| 12 | OEFROMPERI | Output enable from peripheral before override |
| 9 | OUTTOPAD | Output to pad after override |
| 8 | OUTFROMPERI | Output from peripheral before override |

Reserved: bits 31:30, 15:14, 11:10 and 7:0.

**GPIOn_CTRL** (datasheet Table 8, printed p.21-22):

| Bits | Field | Type | Reset | Values |
|---|---|---|---|---|
| 31:30 | IRQOVER | RW | 0x0 | 0 = don't invert, 1 = invert, 2 = drive low, 3 = drive high |
| 28 | IRQRESET | SC | 0x0 | 1 = reset the interrupt edge detector |
| 27:20 | IRQMASK_DB_LEVEL_HIGH, IRQMASK_DB_LEVEL_LOW, IRQMASK_F_EDGE_HIGH, IRQMASK_F_EDGE_LOW, IRQMASK_LEVEL_HIGH, IRQMASK_LEVEL_LOW, IRQMASK_EDGE_HIGH, IRQMASK_EDGE_LOW (bit 27 down to bit 20) | RW | 0x0 | |
| 17:16 | INOVER | RW | 0x0 | 0 = don't invert, 1 = invert, 2 = drive low, 3 = drive high |
| 15:14 | OEOVER | RW | 0x0 | 0 = from the peripheral selected by funcsel, 1 = inverse, 2 = disable output, 3 = enable output |
| 13:12 | OUTOVER | RW | 0x0 | 0 = from the peripheral selected by funcsel, 1 = inverse, 2 = drive low, 3 = drive high |
| 11:5 | F_M | RW | 0x04 | Filter/debounce time constant M |
| 4:0 | FUNCSEL | RW | **0x1f** | "Function select. 31 == NULL." |

Linux masks match: `pinctrl-rp1.c` L66-84. FUNCSEL mask is `0x1f`. OUTOVER is at bit 12, OEOVER at bit 14, INOVER at bit 16, IRQRESET is BIT(28) and IRQOVER is at bit 30.

### 3.4 SYS_RIO registers

- **Datasheet §3.3** (printed p.34-35):
  > "The Registered IO (RIO) interface allows the host processor to manipulate GPIOs. There are four registers: • RIO_OUT controls the GPIO output drive • RIO_OE controls the GPIO output drive enable • RIO_NOSYNC_IN samples the GPIO inputs directly • RIO_SYNC_IN samples the GPIO inputs, each synchronised with a 2-stage synchroniser to clk_sys. These registers have aliases at the SET, CLEAR, and XOR offsets where writes to these addresses are atomically committed."
  
  Base: "sys_rio0 APB Y 0x400e0000" (Table 23).
- **Offsets (from code, not from the datasheet):** `RIO_OUT 0x00`, `RIO_OE 0x04`, `RIO_IN 0x08`.
  - Linux `pinctrl-rp1.c` L123-125.
  - raspberrypi/utils `pinctrl/gpiochip_rp1.c` L42-44: `RP1_GPIO_SYS_RIO_REG_OUT_OFFSET 0x0`, `RP1_GPIO_SYS_RIO_REG_OE_OFFSET 0x4`, `RP1_GPIO_SYS_RIO_REG_SYNC_IN_OFFSET 0x8`. So 0x08 is the synchronised input.
- Bit n of each register is GPIO n of that bank (`1 << pin->offset`).
- **Linux usage:**
  - Set output high or low: `pinctrl-rp1.c` L716-718: `writel(1 << offset, rio + RIO_OUT + (value ? 0x2000 : 0x3000))`.
  - Set direction: L702-707: `rio + RIO_OE + (is_input ? 0x3000 : 0x2000)`.
- **UNCONFIRMED:** the RIO_NOSYNC_IN offset. 0x0c would be the natural guess, but no source gives it.

### 3.5 PADS_BANK0

- **Datasheet Table 19-21** (printed p.32-34):
  - `0x00` VOLTAGE_SELECT: bit 0, 0 = 3.3 V (DVDD >= 2V5), 1 = 1.8 V. Reset 0.
  - `GPIOn` pad control at `0x04 + 4*n` (`0x04` to `0x70`).
- **Pad control bits:**

| Bits | Field | Type | Reset | Meaning |
|---|---|---|---|---|
| 31:8 | Reserved | | | |
| 7 | **OD** | RW | **0x1** | "Output disable. Has priority over output enable from peripherals" |
| 6 | **IE** | RW | **0x0** | "Input enable" |
| 5:4 | **DRIVE** | RW | 0x1 | 0 = 2 mA, 1 = 4 mA, 2 = 8 mA, 3 = 12 mA |
| 3 | **PUE** | RW | varies | "Pull up enable" |
| 2 | **PDE** | RW | varies | "Pull down enable" |
| 1 | SCHMITT | RW | 0x1 | "Enable schmitt trigger" |
| 0 | SLEWFAST | RW | 0x0 | "Slew rate control. 1 = Fast, 0 = Slow" |

- **Matching code:**
  - Linux `pinctrl-rp1.c` L127-143: SLEWFAST bit 0, SCHMITT bit 1, PULL bits 3:2, DRIVE bits 5:4, IN_ENABLE bit 6, OUT_DISABLE bit 7.
  - raspberrypi/utils `gpiochip_rp1.c` L33-36: `OD (1<<7)`, `IE (1<<6)`, `PUE (1<<3)`, `PDE (1<<2)`.
  - Linux pads pointer: `pads + 0x0004 + 4*n` (`pinctrl-rp1.c` L291-296 bank table, L1652-1653).
- **Reset defaults matter for the emulator:** CTRL.FUNCSEL resets to 0x1f (NULL), and the pad resets with OD=1 and IE=0. Linux's `rp1_set_fsel` (L676-694) therefore also clears OD and sets IE whenever it selects a function.

### 3.6 Bank structure (IO_BANK0, 1, 2)

`pinctrl-rp1.c` L291-296 and the utils equivalent (`gpiochip_rp1.c` L11-19):

| Bank | GPIOs | io_bank offset | sys_rio offset | pads offset |
|---|---|---|---|---|
| 0 | 0-27 | `0x0000` (`0x400d0000`) | `0x400e0000` | `0x400f0000` |
| 1 | 28-33 | `0x400d4000` | `0x400e4000` | `0x400f4000` |
| 2 | 34-53 | `0x400d8000` | `0x400e8000` | `0x400f8000` |

Datasheet §3.1 (printed p.14): "NOTE IO_BANK1 and IO_BANK2 are reserved for internal use." On the Pi 5 board they carry signals such as the PWR LED (GPIO 44, section 4) and the Ethernet PHY reset (GPIO 32).

### 3.7 Function select values

- **Datasheet Table 4 "GPIO function selection"** (printed p.15): columns a0 to a8.
  - Every bank-0 GPIO has **a5 = SYS_RIO[n]**, a6 = PROC_RIO[n] and a7 = PIO[n].
  - **GPIO14:** a0 PWM0[2], a1 DPI_D[10], a2 UART4_CTS, a3 I2C3_SDA, **a4 UART0_TX**, a5 SYS_RIO[14], a6 PROC_RIO[14], a7 PIO[14], a8 SPI5_SIO[0].
  - **GPIO15:** a0 PWM0[3], a1 DPI_D[11], a2 UART4_RTS, a3 I2C3_SCL, **a4 UART0_RX**, a5 SYS_RIO[15], a6 PROC_RIO[15], a7 PIO[15], a8 SPI5_SCLK.
- **Linux:**
  - `pinctrl-rp1.c` L100-103: `RP1_FSEL_ALT0 0x00`, `RP1_FSEL_GPIO 0x05`, `RP1_FSEL_NONE 0x09`, `RP1_FSEL_NONE_HW 0x1f`.
  - L496-497: `PIN(14, pwm0, dpi, uart4, i2c3, uart0, gpio, proc_rio, pio, spi5)` and `PIN(15, ...)` with the same functions.
- **raspberrypi/utils:** `gpiochip_rp1.c` L71 `RP1_FSEL_SYS_RIO = RP1_FSEL_ALT5`. L99-100: GPIO14 a4 "TXD0", GPIO15 a4 "RXD0".
- **Device tree:** `rp1.dtsi` L496-506 `rp1_uart0_14_15`: gpio14 `function = "uart0"`, `bias-disable`; gpio15 `function = "uart0"`, `bias-pull-up`.
- **Circle:** `lib/serial.cpp` L166-170: device 0 TXD `{14, 4}`, RXD `{15, 4}`.

**Result:**
- **FUNCSEL = 5** selects SYS_RIO, which is what Linux calls "gpio".
- **FUNCSEL = 4** on GPIO14/15 selects UART0 TX/RX.

### 3.8 RP1 UART0 and clocks

- **UART type:** datasheet §3.2 (printed p.34):
  > "RP1 has six instances of a UART peripheral, five of which are available on GPIO bank 0, based on the ARM Primecell UART (PL011) (Revision r1p5)", with "Separate 32 × 8 Tx and 32 × 12 Rx FIFOs".
  
  `rp1.dtsi` L62-77: `compatible = "arm,pl011-axi"`, `arm,primecell-periphid = <0x00341011>`.
- **Clocks:**
  - Datasheet §2.5.5 (printed p.13): "UART interfaces have an independent baud clock (clk_uart), typically 48MHz."
  - Datasheet §2.5.2 (printed p.12): "The Core clock (clk_sys) typically runs at 200MHz."
  - Datasheet §2.5: "The reference clock is a 50MHz crystal input."
  - `rp1.dtsi` L45-58 assigns `RP1_CLK_SYS` = 200000000.
  - Circle `lib/serial.cpp` L349-357 uses `nClockRate = 50000000` for RP1 UARTs.
  - The actual UARTCLK is **UNCONFIRMED**: 48 MHz per the datasheet ("typically") versus 50 MHz per circle.

### 3.9 PIO

- **Address:** pio is at `0x40178000` (Table 2). `rp1.dtsi` L1056-1068: `reg = <0xc0 0x40178000 0x0 0x20>`, with `firmware = <&rp1_firmware>`.
- **The datasheet (2023-11-07 build) has no PIO register chapter.**
- **Raspberry Pi blog "PIOLib: A userspace library for PIO control"** (PhilE, 2024-12-17, https://www.raspberrypi.com/news/piolib-a-userspace-library-for-pio-control/):
  > "RP1 is blessed with a single PIO block — almost identical to the two that RP2040 has", "four state machines and a 32-entry instruction memory", "making the PIO registers inaccessible over PCIe", "the only exceptions are the state machine FIFOs", "This makes it impossible to control PIO directly from the host processors".
- **Consequence for the emulator:** the Arm cores can reach only the PIO FIFOs. Configuration goes through RP1's own M3 firmware via the mailbox.

---

## 4. ACT and PWR LEDs on Pi 5

Source: raspberrypi/linux `arch/arm64/boot/dts/broadcom/bcm2712-rpi-5-b.dts` L23-39:

```
led_pwr: led-pwr { label = "PWR"; gpios = <&rp1_gpio 44 GPIO_ACTIVE_LOW>; default-state = "off"; linux,default-trigger = "none"; };
led_act: led-act { label = "ACT"; gpios = <&gio_aon 9 GPIO_ACTIVE_LOW>; default-state = "off"; linux,default-trigger = "mmc0"; };
```

Line names: `bcm2712-rpi-5-b.dts` L636 `"2712_STAT_LED", // AON_GPIO_09` and L711 `"RP1_STAT_LED", // GPIO44`.

### 4.1 ACT (green)

- **Controller:** **BCM2712 AON GPIO** (`gio_aon`, `0x10_7d51_7c00`), **pin 9**, bank 0. It is not on RP1, so it works without the PCIe link.
- **Registers:** brcmstb GPIO, Linux `drivers/gpio/gpio-brcmstb.c` L16-37: per-bank registers in the order ODEN, DATA, IODIR, EC, EI, MASK, LEVEL, STAT. Each is 4 bytes, so the bank stride is 0x20.
  - DATA = base + 0x04.
  - IODIR = base + 0x08. L670-672: "direction bits have 0 = output and 1 = input", and "no set/clear regs".
- **Circle on Pi 5** (`include/circle/bcm2712.h` L60-63, `lib/actled.cpp` L49-50, L75 and L91):
  - `ARM_GPIO2_DATA0 = ARM_IO_BASE + 0x1517C00 + 0x04`, which is `0x10_7d51_7c04`.
  - `ARM_GPIO2_IODIR0` = `0x10_7d51_7c08`.
  - Output: `IODIR0 &= ~BIT(9)`.
  - `On()`: `DATA0 |= BIT(9)`. `Off()`: `DATA0 &= ~BIT(9)`.
- **Polarity: UNCONFIRMED at the physical level.** The DT marks the pin `GPIO_ACTIVE_LOW`, but circle turns the LED "On" by driving it **high**. The user documentation is consistent with the circle reading. `configuration/led_blink_warnings.adoc` L91-102:
  > "Raspberry Pi 5 and 500+ use a bi-colour (red and green) LED to indicate power and activity." ... "Remains green while the system is running." "Flashes off to indicate microSD card activity."
  
  With the DT's active-low flag and the `mmc0` trigger, the pin sits high when idle (green on) and goes low during SD activity (green off). That fits "pin high = green lit". This is an inference; there is no published Pi 5 schematic.
- The DT allows overriding polarity: `bcm2712-rpi.dtsi` L179-181 `act_led_gpio`, `act_led_activelow`, `act_led_trigger`.

### 4.2 PWR (red)

- **Controller:** **RP1 GPIO 44** (bank 2, bit 10). Its registers are:
  - CTRL at `0x400d8000 + 10*8 + 4` = `0x400d_8054`, CPU `0x1f_000d_8054`.
  - RIO bit 10 at `0x400e_8000`, CPU `0x1f_000e_8000`.
  - Pad at `0x400f_8000 + 4 + 10*4` = `0x400f_802c`, CPU `0x1f_000f_802c`.
  
  These are derived from the bank table in 3.6.
- **Polarity:** the DT says `GPIO_ACTIVE_LOW` with `default-state = "off"`. Physical polarity is **UNCONFIRMED**.
- **Physical LED:** Pi 5 has **one bi-colour LED** (red and green), "located next to the power button" (`led_blink_warnings.adoc` L93). "Illuminates red when power is first applied. Changes to green as firmware startup progresses."
- Overrides: `bcm2712-rpi.dtsi` L238-240 `pwr_led_gpio`, `pwr_led_activelow`, `pwr_led_trigger`.

---

## 5. GPIO toggle rates and PCIe latency

### 5.1 Datasheet statements on RP1 latency (primary)

RP1 datasheet §3.3.1 (printed p.35):

- > "The PCIe link between RP1 and the host processor inserts an unavoidable amount of latency, typically 1μs at the design link width and speed."
- §3.3.1.1: > "PCIe reads consist of a request and a response, therefore incur at least double the link latency. To avoid round-tripping twice in a poll-type loop, it is recommended to insert a write barrier after the last write that toggles a pin, then issue the read."
- §3.3.1.2: > "Writes across PCIe are naturally pipelined, as they are all Posted transactions. Pipelining writes using stores without memory barriers and using CPU-local busy-wait loops to space them will largely hide the effect of latency ... For AARCH64, the recommended mapping is Device_nGnRE."
- §3.3.1.3: > "If PCIe ASPM is enabled ... This will add delays of approximately 2μs for an L0s wake and 5μs for an L1 wake." The Pi 5 DT sets `aspm-no-l0s` on pcie2 (`bcm2712-rpi-5-b.dts` L133).
- Note in §3.3.1.1: > "Other bus master read activity to peripherals sharing the same APB splitter as RIO0, namely the ADC, may affect the speed at which RIO operations happen."

### 5.2 Statements by a Raspberry Pi engineer

https://forums.raspberrypi.com/viewtopic.php?t=356922&start=1200 ("Raspberry Pi 5 discussion thread", page 49). User jdb, ranked "Raspberry Pi Engineer & Forum Moderator":

- 2024-05-31: "RP1 GPIOs are rated up to 50MHz toggle."
- 2024-06-01: "Latency != throughput." "RP1 will internally pace writes to RIO (because it's an APB peripheral) at clk_sys/2" "so you can update the state of a pin at 100MHz." "What kills performance is if a read with a memory barrier is executed". jdb also called a 20 MHz figure "suspicious".

### 5.3 Measurements

| Path | Pi 5 | Pi 4 | Source |
|---|---|---|---|
| Direct register write loop from the CPU (set/clear) | about **20 MHz** ("preliminary") | about **131 MHz** (parenthetical, no scope image) | hzeller/rpi-gpio-dma-demo README @ `ec8b3baa`, example 1: "Preliminary measurements with the Pi 5 shows that it is slower than even the Raspberry Pi 1: The Raspberry Pi 5 only reaches about **20Mhz**." The Pi 4 column says "(about 131Mhz)" |
| WiringPi 3.20, C (mmap of `/dev/gpiomem0` to RP1) | 20.0 MHz (50 ns period) | not given | deepbluembedded.com "Raspberry Pi GPIO Library Comparison (Pi 5)", Khaled Magdy, 2026, Pi 5 8GB, Trixie, oscilloscope (third-party blog) |
| libgpiod v2, C (kernel char device) | **870 kHz** | not given | same blog |
| libgpiod v2, C++ | 792 kHz | not given | same blog |
| libgpiod v2 Python bindings | 298 kHz | not given | same blog |
| lgpio C / Python | 781 kHz / 458 kHz | not given | same blog |
| gpiozero / RPi.GPIO (rpi-lgpio) Python | 131 kHz / 129 kHz | not given | same blog |
| Python gpiod / gpiozero | 286 kHz / 94 kHz | not given | Adafruit Playground (MakerMelissa), quoted by forum user hippy on 2024-06-01 in the thread above. The original page needs an Adafruit login and I could not read it |

**PIO toggle rate on Pi 5: UNCONFIRMED.** No published measurement found. PIOLib (Raspberry Pi blog above): "most PIOLib operations take at least 10 microseconds."

**Pi 4 libgpiod toggle rate: UNCONFIRMED.** No primary measurement found.

**Measured single-read round-trip latency from the CPU to an RP1 register: UNCONFIRMED.** Only the datasheet's "typically 1μs" link latency and "at least double" for reads are available. A third-party blog (ptob.dev, "Raspberry Pi 5 PPS Timing with RP1 PIO and chrony") is reported by search to measure 1.23–1.31 µs for two direct PCIe accesses, but the page returned HTTP 403 and I could not verify it.

---

## 6. Cortex-A76 in BCM2712: clocks, caches and latencies

### 6.1 Clock and caches (primary)

- **Raspberry Pi documentation** `processors/bcm2712.adoc` L5 and L9-12 (https://www.raspberrypi.com/documentation/computers/processors.html#bcm2712):
  > "quad-core Arm Cortex-A76 CPU cluster, clocked at up to 2.4 GHz, with 512 kB per-core L2 caches and a 2 MB shared L3 cache" ... "64 kByte I and D caches" ... "A 32-bit LPDDR4X memory interface provides up to 17 GB/s of memory bandwidth".
- **Product brief** (p.2): "Broadcom BCM2712 2.4GHz quad-core 64-bit Arm Cortex-A76 CPU, with Cryptographic Extension, 512KB per-core L2 caches, and a 2MB shared L3 cache"; "**LPDDR4X-4267** SDRAM (options for 1GB, 2GB, 4GB, 8GB and 16GB)".
- **Device tree geometry** (`bcm2712.dtsi` L62-170):
  - L1 D: 64 KiB, 64 B lines, 256 sets (4-way).
  - L1 I: 64 KiB, 64 B lines, 256 sets (4-way).
  - L2: 512 KiB per core, 64 B lines, 1024 sets (8-way), unified.
  - L3: 2 MiB shared, 64 B lines, 2048 sets (16-way), unified.
  - The DT comments cite Arm TRM 100798 (A76) and 100453 (DSU).
- **Measured clocks** (sbc-bench, ThomasKaiser/sbc-bench `results/8-NK.txt` @ master `55f41eb1`, Pi 5 Model B Rev 1.1, 2025-01-09):
  > "Cpufreq OPP: 2400 ThreadX: 2400 Measured: 2399 @ 0.8750V"
  
  The same run lists `arm_freq_min=1500`.
- **DRAM speed** in the BCM2712 boot log (rpi-eeprom issue #672, CM5):
  > "Initialising SDRAM rank 2 total-size: 32 Gbit 4267 (0x15 0x15)" and "DDR 4267 1 0 32 152 BL:1"

### 6.2 Load-to-use latency

**Measured on a Pi 5 at 2.4 GHz** (sbc-bench `results/8-NK.txt`, "Executing ramlat on cpu0 (Cortex-A76), results in ns", column 1xPTR, Linux with 4K TLB effects):

| Working set | Latency | Cycles at 2.4 GHz |
|---|---|---|
| 4k-64k (L1) | **1.667 ns** | **4.0** |
| 128k-256k (L2) | **5.05-5.11 ns** | about 12 |
| 512k | 7.0-9.6 ns | (L2/L3 boundary) |
| 1024k-2048k (L3) | **17.1-23.4 ns** | about 41-56 |
| 4096k | about 67-79 ns | (DRAM plus TLB) |
| 32768k-131072k (DRAM) | **111.6-117.9 ns** | |

The tinymembench "single random read" figures in the same file are: 1048576 B 10.0 ns, 2097152 B 16.3 ns, 67108864 B 107.1 ns (these are extra latency over L1).

**Other Cortex-A76 numbers (not BCM2712):** 7-cpu.com "ARM Cortex-A76" (https://7-cpu.com/cpu/Cortex-A76.html), measured on a Snapdragon 855 at about 2.84 GHz:

| Level | Latency |
|---|---|
| L1 data | 4 cycles |
| L2 | 11 cycles |
| L3 | 11 cycles + 10 ns |
| RAM | 11 cycles + 140 ns |
| Branch mispredict | 14 cycles |

**Arm's own published load-to-use latencies for A76: UNCONFIRMED.** I could not retrieve the Cortex-A76 Software Optimization Guide or TRM 100798 text: documentation-service.arm.com returned 404/500 and developer.arm.com is rendered by JavaScript. Search snippets attribute "4-cycle L1, 9-cycle L2, 26-31-cycle L3" to WikiChip and AnandTech, which are secondary and unverified here.

---

## 7. Board geometry for a 3D model

### 7.1 Mechanical drawing

https://datasheets.raspberrypi.com/rpi5/raspberry-pi-5-mechanical-drawing.pdf. The same document is RP-008347-DS-1 on https://pip.raspberrypi.com/categories/892-raspberry-pi-5. All dimensions are in mm, scale "1:1 @A4". Notes on the drawing:

> "All dimensions are approximate and for reference purposes only. The dimensions shown should not be used for producing production data" / "Not all of the board components are shown." / "Dimensions may be subject to change".

**Labelled dimensions:**

| Item | Value | How it is drawn |
|---|---|---|
| Board | **85 × 56** | Corners are rounded; the corner radius is not dimensioned |
| Mounting holes | **ø2.7**, centres **58 apart horizontally**, **49 apart vertically** | First column of holes 3.5 from the left edge. 3.5 from the top and bottom edges is derived: (56 − 49)/2 = 3.5 |
| Two extra holes | **ø3** | One 6 below the top-right mounting hole, one 6 above the bottom-left mounting hole (the two "6" dimensions). Their function is not labelled; probably Active Cooler mounting holes (UNCONFIRMED) |
| 40-pin header centre | **29 from the left mounting-hole centre** | So 32.5 from the left edge |
| USB-C centre | **11.2** from the left edge | Along the bottom edge |
| micro-HDMI 0 / 1 centres | **25.8** / **39.2** from the left edge | Along the bottom edge |
| Right-edge connector centres, from the bottom edge | **47** (upper USB pair), **29.1** (middle USB pair), **10.2** (Ethernet) | |
| Right-edge overhang | **3** | Ethernet and USB jacks overhang the board edge, side view |
| Left-edge features | **18.4** and **13.3** above the bottom edge | Not labelled; plausibly the power button and the LED, since the docs say the LED is "next to the power button" (UNCONFIRMED) |
| Side-view callouts | 0.45, 4.1, 3.2, 3.4, 4.4, 4.1 | Meaning not labelled (UNCONFIRMED) |
| Board thickness | not given | UNCONFIRMED; use the STEP model |

**Connector and part locations given in text (primary):**

- **Fan connector:** `raspberry-pi/frequency-management.adoc` L77:
  > "the four-pin JST-SH PWM fan connector located in the upper right of the board between the 40-pin GPIO header and the USB 2.0 ports." Pinout L101-112: 1 +5V, 2 PWM, 3 GND, 4 Tach, 1 mm pitch JST-SH.
  
  This also identifies the upper USB pair (47 from the bottom edge) as the USB 2.0 ports, so the middle pair (29.1) is USB 3.0. That second step is an inference.
- **RTC battery J5:** `raspberry-pi/rtc.adoc` L3:
  > "When the components are facing up and the logo is in the correct orientation, the J5 connector is located towards the near left corner of the board and to the right of the USB-C power connector."
- **J2 power button pads:** `raspberry-pi/power-button.adoc` L28: "The J2 jumper is located between the RTC battery connector and the board edge."
- **PCIe FPC:** `raspberry-pi/pcie.adoc` L6: "Raspberry Pi 5 has an FPC connector on the left side of the board."
- **Debug UART:** a 3-pin JST-SH, 1.0 mm pitch (DT comment, section 2.1). The Raspberry Pi Debug Connector Specification (https://datasheets.raspberrypi.com/debug/debug-connector-specification.pdf) gives pin 1 RX, pin 2 GND, pin 3 TX (target perspective) and "a 1.0mm pitch 3-pin JST 'SH' connector either BM03B-SRSS-TB (top entry) or SM03B-SRSS-TB (side entry)".
  - Location "between the HDMI ports" comes only from non-Raspberry-Pi documentation (Zephyr Pi 5 board doc: https://docs.zephyrproject.org/latest/boards/raspberrypi/rpi_5/doc/index.html). The drawing does show a small outline between the two micro-HDMI connectors. Treat the location as UNCONFIRMED from a Raspberry Pi primary source.
- **"Introducing: Raspberry Pi 5!"** (Raspberry Pi News, September 2023, https://www.raspberrypi.com/news/introducing-raspberry-pi-5/):
  > "the Renesas DA9091 "Gilmour" power-management IC (PMIC)"; "Broadcom BCM54213 Gigabit Ethernet PHY"; "Infineon CYW43455"; "JST connectors for the RTC battery (two pins), Arm debug and UART (three pins)"; "A four-lane PCI Express 2.0 interface provides a 16Gb/s link back to BCM2712."

**Positions of unlabelled outlines, measured by me from the rendered drawing:** about ±0.5 mm. Origin is the top-left board corner (40-pin header edge at the top, USB/Ethernet on the right, USB-C/HDMI along the bottom); x to the right, y downward. **Part identities are my inference and UNCONFIRMED.**

| Outline | x range | y range | Likely identity |
|---|---|---|---|
| 40-pin header | 7.3-58.0 | 1.0-6.0 | header (square pin-1 pad at about (8.4, 4.8)) |
| Shielded rectangle | 7.3-17.7 | 7.2-20.3 | wireless module |
| Rectangle | 25.9-40.5 | 12.0-22.0 | LPDDR4X SDRAM |
| Square with heat spreader | 24.6-41.7 | 24.8-41.7 | BCM2712 |
| Square | 52.4-64.5 | 15.1-27.0 | RP1 |
| Rotated square | centre about (64.0, 32.6) | | Ethernet PHY |
| Square with four inductor-like parts above it | 8.3-14.3 | 37.9-43.9 | PMIC |
| Two vertical FPC outlines | 47.3-50.3 and 53.5-56.5 | 39.9-55.4 | CAM/DISP 0 and 1 |
| 2×2 pins | 59.0-64.1 | 44.1-49.2 | PoE header |
| Rectangle between USB-C and HDMI0 | 17.0-21.1 | 49.9-52.7 | J5 battery connector (matches the doc text) |
| Rectangle between HDMI0 and HDMI1 | 29.7-35.1 | 50.4-53.7 | debug UART connector |
| Left-edge FPC | 1.3-4.7 | 20.7-31.3 | PCIe FPC (matches the doc text) |
| Upper-right rectangle | 65.3-68.4 | 1.0-7.1 | fan connector (matches the doc text) |
| USB stack 1 | 71.0-88.2 | 2.0-16.1 | USB 2.0 pair |
| USB stack 2 | 71.0-88.2 | 20.0-33.9 | USB 3.0 pair |
| Ethernet | 66.8-88.2 | 37.9-54.0 | RJ45 |

### 7.2 Official STEP model and its license

- **Files:** https://datasheets.raspberrypi.com/rpi5/RaspberryPi5-step.zip (13,270,704 bytes when downloaded on 2026-12-10). It contains `rpi-5b_no_graphics.step` (77,627,469 bytes, dated 2026-05-27, FreeCAD/Open CASCADE export, `SI_UNIT(.MILLI.,.METRE.)`) and `LICENSE.txt`. The same model is listed on the Product Information Portal as RP-010083-CA-1 "rpi-5 3D STEP - No Graphics small file" and RP-010082-CA-1 "rpi-5 3D STEP - With Graphics large file", both updated 11 Jun 2026.
- **License:** **MIT.** `LICENSE.txt` inside the zip:
  > "This 3D model is provided under the MIT license included at the end of this file. The 3D model may incorporate individual 3D models that have been provided by third parties with permission to redistribute. No additional license terms are imposed by this use of third party provided 3D models, where applicable." ... "provided here for guidance only and without guarantee of accuracy" ... "= MIT License = Copyright (c) 2026 Raspberry Pi Ltd".
- **Site policy:** https://www.raspberrypi.com/licensing/ says that, unless a STEP file includes its own licensing information, "that file is provided for information only". This one does include its own license, so the MIT terms apply.
- **Part names are generic.** The STEP products are named `OBJ0`…`OBJ9999`, so components cannot be identified by name. You would have to recover them from geometry.

---

## 8. Boot sequence stages and timing

### 8.1 Stages (Raspberry Pi documentation)

`raspberry-pi/bootflow-eeprom.adoc`:

1. **First stage (boot ROM)** (L6-23): "SoC powers up"; "Read OTP to determine if the `nRPIBOOT` GPIO is configured"; "Check SPI EEPROM for second stage loader" (L17); fall back to `recovery.bin` over USB device boot.
2. **Second stage bootloader, from SPI EEPROM** (L27-70): "Initialise clocks and SDRAM" (L33), "Read the EEPROM configuration file", then iterate over `BOOT_ORDER` (SD, NVMe, USB, network, RPIBOOT).
3. **Pi 5 difference** (L74-77):
   > "Instead of loading `start.elf`, the firmware loads the Linux kernel. Effectively, the bootloader has an embedded version of `start.elf`."
4. **start*.elf is not used on Pi 5.** `config_txt/boot.adoc` L14:
   > "The firmware for Raspberry Pi 5, 500, 500+, and Compute Module 5 is stored within the bootloader EEPROM image, not in the boot partition. These devices ignore the `start*.elf` and `fixup*.dat` files in the boot partition". L163 (`boot_load_flags`): "Not relevant on Raspberry Pi 5 because there is no `start.elf` file."
5. **Arm stage:** TF-A BL31 at EL3 (embedded `armstub8-2712.bin` equivalent), then the kernel at EL2 (sections 1.4-1.6).

### 8.2 Which processor runs each stage

- **Loader stages run on the VideoCore VPU.** TF-A `docs/plat/rpi5.rst`:
  > "The VPU will preload a BL33 AArch64 image named either `kernel_2712.img` or `kernel8.img`" and "all VPU blobs have been moved into EEPROM (former start4.elf & fixup4.dat)".
  
  `config_txt/boot.adoc` L5: "These options specify the firmware files transferred to the VideoCore GPU prior to booting." The embedded firmware reports itself as ThreadX: sbc-bench `results/8-NK.txt` "Raspberry Pi ThreadX version: 2025/01/08 ... version 97facbf4 (release) (embedded)".
- **BL31 runs on the Arm cores at EL3; the kernel runs at EL2** (section 1).
- **UNCONFIRMED:** an explicit Raspberry Pi statement that the boot ROM and SPI second stage execute on the VideoCore VII VPU, as opposed to the loader stage generally.
- **GPU naming conflict:** the product brief says "800MHz VideoCore VII GPU"; `processors/bcm2712.adoc` L17-18 says "VideoCore V3D VII ... 960 MHz versus 500 MHz on Raspberry Pi 4".

### 8.3 Timing: example UART boot log from BCM2712 (CM5)

The CM5 uses the same BCM2712 firmware family. Source: https://github.com/raspberrypi/rpi-eeprom/issues/672, issue body by Frederik-Polen, 2025-02-27, bootloader 2025/02/12 `f788aab6`, booting from SD, HDMI1 connected. The left column is seconds. Its fractional part is printed inconsistently (it goes backwards within a second, for example "4.98" followed by "4.01"), so use the `MESS:hh:mm:ss.µs` stamps and the "Starting OS N ms" figure for precise timing.

```
1.22 RPi: BOOTSYS release VERSION:f788aab6 DATE: 2025/02/12 TIME: 10:51:52
  1.50 RP1_BOOT chip ID: 0x20001927
  1.72 Initialising SDRAM rank 2 total-size: 32 Gbit 4267 (0x15 0x15)
  1.78 DDR 4267 1 0 32 152 BL:1
  3.47 OTP boardrev c04180 bootrom a a
  4.53 PCI2 init
  4.53 PCI2 reset
  4.98 PCIe scan 00001de4:00000001
  4.01 RPi: BOOTLOADER release VERSION:f788aab6 DATE: 2025/02/12 TIME: 10:51:52
  4.42 Boot mode: SD (01) order 0
  4.16 Read config.txt bytes     2570 hnd 0x6b
  4.69 MESS:00:00:04.869821:0: Initial voltage 800000 temp 36730
  5.63 Loading 'bcm2712-rpi-cm5-cm5io.dtb' to 0x00000000 offset 0x100
  5.74 BMD "armstub8-2712.bin" not found
  5.78 Loading 'kernel_2712.img' to 0x00000000 offset 0x200000
  5.14 Read kernel_2712.img bytes   628552 hnd 0xaaa1
  5.16 PCI1 reset
  5.28 PCI2 reset
  5.85 MESS:00:00:05.885662:0: Starting OS 5885 ms
NOTICE:  BL31: v2.6(release):v2.6-240-gfc45bc492
NOTICE:  BL31: Built : 12:55:13, Dec  4 2024
```

(Lines are excerpted from the full log in the issue, lines 31-143 of the downloaded copy.)

- **The SPI bootloader has two parts:** "BOOTSYS" at about 1.2 s initialises SDRAM and brings up RP1/PCIe, then "BOOTLOADER" at about 4.0 s handles the boot media, config and kernel load.
- **This SD boot reaches "Starting OS" at 5885 ms.**
- **Pi 5 board examples:**
  - https://github.com/raspberrypi/rpi-eeprom/issues/926 (Pi 5 4 GB, rev c04170, HTTP boot of a signed boot.img): "RPi: BOOTSYS release" at 1.76 and "Starting OS 33267 ms". The long time comes from network boot.
  - https://github.com/raspberrypi/rpi-eeprom/issues/702 (Pi 5): "010485.395: Starting OS 10485 ms".
- **Firmware speed-ups:** rpi-eeprom release notes L490-503: enabling turbo clocks before kernel loading "reduces boot time by approximately 1 second on a Pi5 booting from NVMe".
- **UNCONFIRMED:** a typical Pi 5 (not CM5) SD-card UART log with every line, from a Raspberry Pi source. I found only fragments (forum t=393990) and atypical network-boot logs.

---

## UNCONFIRMED items

1. Where the Pi 5 firmware loads a **headerless** image (raw Rust binary) when `kernel_address` is not set. Linux images with a header load at `0x200000`. Set `kernel_address` explicitly.
2. The exact register and system-register state at kernel entry beyond x0-x3 and the EL2h/DAIF-masked SPSR: other GPRs, SP, SCTLR_EL2, HCR_EL2, MMU and cache state.
3. The final DTB address passed in x0 (firmware-chosen; overridable with `device_tree_address`).
4. Whether `device_tree=` (no DT) works on Pi 5, given `os_check`.
5. RP1 state after `pciex4_reset=0` without `enable_rp1_uart=1`: GPIO14/15 FUNCSEL, UART0 enable, clocks.
6. UART10 (debug UART) reference clock: DT 9.216 MHz versus TF-A 44.2368 MHz.
7. RP1 UART0 reference clock: datasheet "typically 48MHz" versus circle's 50 MHz.
8. RP1 `RIO_NOSYNC_IN` offset. OUT 0x00, OE 0x04 and SYNC_IN 0x08 are confirmed only from code, not from the datasheet.
9. Physical polarity of the ACT LED (AON GPIO 9) and the PWR LED (RP1 GPIO 44). The DT says active-low for both; circle drives AON GPIO 9 **high** for "On", and the documented behaviour suggests pin high = green lit.
10. Measured PIO toggle rate on Pi 5. The PIO clock rate.
11. Pi 4 libgpiod toggle rate. The Pi 4 direct-register 131 MHz is a parenthetical "about" figure in hzeller's README with no scope image.
12. A measured single-read CPU-to-RP1 round-trip latency in ns. Only the datasheet's "typically 1μs" link latency and "at least double" for reads are available; the ptob.dev 1.23–1.31 µs figure was not verifiable (HTTP 403).
13. Arm-published load-to-use latencies for Cortex-A76 L1, L2 and L3 (Software Optimization Guide or TRM not retrievable). The measured Pi 5 numbers in 6.2 are third-party (sbc-bench).
14. Board thickness, corner radius, and the meaning of the side-view callouts (0.45, 4.1, 3.2, 3.4, 4.4, 4.1) in the mechanical drawing.
15. Identities and positions of BCM2712, RP1, RAM, PMIC, wireless module, Ethernet PHY, MIPI and PoE outlines. My measurements come from unlabelled drawing outlines.
16. The left-edge features at 18.4 and 13.3 mm from the bottom edge (likely the power button and the LED).
17. The two ø3 holes being Active Cooler mounts.
18. The debug UART connector being between the two micro-HDMI ports: Zephyr docs and the drawing support it, but I found no Raspberry Pi text that says so.
19. An explicit Raspberry Pi statement that the boot ROM and the SPI second stage run on the VideoCore VII VPU.
20. A complete, typical Pi 5 (not CM5) SD-boot UART log with timestamps from a Raspberry Pi source.
21. The PSCI function ID 0xC4000003 for CPU_ON (SMC64) is taken from circle's code, which cites Arm DEN 0022D §5.1.4. I did not fetch the PSCI spec itself.

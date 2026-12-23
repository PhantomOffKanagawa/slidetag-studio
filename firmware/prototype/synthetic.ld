ENTRY(reset_handler)
MEMORY {
    CODE (rx) : ORIGIN = 0x10000, LENGTH = 64K
    RAM (rw) : ORIGIN = 0x100000, LENGTH = 32K
    STORE (rw) : ORIGIN = 0x200000, LENGTH = 4K
}
SECTIONS {
    .vectors : { KEEP(*(.vectors)) } > CODE
    .text : { *(.text*) *(.rodata*) } > CODE
    .bss (NOLOAD) : { *(.bss*) *(COMMON) } > RAM
    .slots (NOLOAD) : { KEEP(*(.slots)) } > STORE
    stack_top = ORIGIN(RAM) + LENGTH(RAM);
}

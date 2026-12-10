.section .text.boot
.global _start
_start:
    mrs     x1, mpidr_el1
    ubfx    x1, x1, #8, #8
    cbnz    x1, park
    adrp    x1, __stack_top
    add     x1, x1, :lo12:__stack_top
    mov     sp, x1
    adrp    x1, __bss_start
    add     x1, x1, :lo12:__bss_start
    adrp    x2, __bss_end
    add     x2, x2, :lo12:__bss_end
zero:
    cmp     x1, x2
    b.hs    cache
    str     xzr, [x1], #8
    b       zero
cache:
    mrs     x1, sctlr_el2
    orr     x1, x1, #(1 << 12)
    msr     sctlr_el2, x1
    isb
    bl      main
park:
    wfe
    b       park

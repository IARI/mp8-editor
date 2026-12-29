/* Stores the system settings that the PC sends. Fujitsu FR60; GNU as for fr30-elf.
 *
 *   F0 7D 4D 50 38 04 <328 bytes, 8-in-7 packed> <checksum> F7                  (see pc-requests.s)
 *
 * The 7-bit sum of everything between 04 and F7 is zero. This is what Kawai's own code does when
 * the SYSTEM menu is left (0xFC09C4): copy the settings to the RAM image of their flash sector,
 * then erase and write that sector (0x7F8000-0x7F9FFF) with Kawai's routine. No setups are in it.
 *
 * The settings in use don't change, so the PC reads the sector back and restarts the MP8.
 */
        .equ    MESSAGE,  0xe15b84
        .equ    LENGTH,   0xe15b78
        .equ    SIZE,     328
        .equ    PACKED,   375
        .equ    IMAGE,    0xff8000
        .equ    SAVE,     0xfb9322      /* erases the sector and writes IMAGE to it */
        .equ    CACHE_OFF, 0xfb3d66
        .equ    CACHE_ON, 0xfb3d70

        .text
        .org    0                       /* 0xfedc00 */
store:  st      rp,@-r15
        ldi:32  #LENGTH,r12
        lduh    @r12,r0
        ldi:32  #6+PACKED+2,r1
        cmp     r1,r0
        bne     9f
        ldi:32  #MESSAGE+6,r2
        ldi:32  #PACKED+1,r3
        ldi:8   #0,r1
1:      ldub    @r2,r0
        add     #1,r2
        add     r0,r1
        add2    #-1,r3
        bne     1b
        ldi:8   #0x7f,r0
        and     r0,r1
        bne     9f
        ldi:32  #CACHE_OFF,r12
        call    @r12
        ldi:32  #MESSAGE+6,r2
        ldi:32  #IMAGE,r3
        ldi:32  #SIZE,r4
2:      ldub    @r2,r5                  /* the high bits of the next 7 bytes, first in bit 6 */
        add     #1,r2
        ldi:8   #7,r6
3:      lsl     #1,r5
        ldi:8   #0x80,r0
        and     r5,r0
        ldub    @r2,r1
        add     #1,r2
        or      r1,r0
        stb     r0,@r3
        add     #1,r3
        add2    #-1,r4
        beq     4f
        add2    #-1,r6
        bne     3b
        bra     2b
4:      ldi:32  #CACHE_ON,r12
        call    @r12
        ldi:32  #SAVE,r12
        call    @r12
9:      ld      @r15+,rp
        ret

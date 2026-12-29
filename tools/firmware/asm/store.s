/* Stores one setup that the PC sends. Fujitsu FR60; GNU as for fr30-elf.
 *
 *   F0 7D 4D 50 38 05 <slot / 128> <slot % 128> <432 bytes> <checksum> F7       (see pc-requests.s)
 *
 * The 7-bit sum of everything between 05 and F7 is zero. This does what the STORE button does
 * (0xFC35D6): copy both setup sectors to RAM, change the setup there, then let Kawai's routine
 * erase and write the sector with it. That routine writes every sector twice, and Kawai's start-up
 * code repairs one from the other if the power went off in between.
 *
 * If it is the current setup, the MP8 uses the new version at once.
 */
        .equ    MESSAGE,  0xe15b84
        .equ    LENGTH,   0xe15b78
        .equ    SIZE,     432
        .equ    STORED,   0x750000
        .equ    IMAGE,    0xf50000
        .equ    BOTH,     0x20000
        .equ    CURRENT,  0xe15842
        .equ    MODE,     0xe159fc
        .equ    ASIDE,    0xe0e86c      /* the setup that SOUND mode goes back to */
        .equ    QUIET,    0xfce488      /* ends all notes */
        .equ    WRITING,  0xfb7268      /* shows "Writing Memory / Don't PowerOFF" */
        .equ    SAVE,     0xfb926a      /* writes one sector (r4 = 0 or 1) from IMAGE */
        .equ    SHOW,     0xfb7e58
        .equ    CACHE_OFF, 0xfb3d66
        .equ    CACHE_ON, 0xfb3d70
        .equ    JUMP,     0xfedf12      /* pedal.s */

        .text
        .org    0                       /* 0xfee100 */
store:  stm1    (r8,r9)
        st      rp,@-r15
        ldi:32  #LENGTH,r12
        lduh    @r12,r0
        ldi:32  #6+2+SIZE+2,r1
        cmp     r1,r0
        bne     9f
        ldi:32  #MESSAGE+6,r2
        ldi:32  #2+SIZE+1,r3
        ldi:8   #0,r1
1:      ldub    @r2,r0
        add     #1,r2
        add     r0,r1
        add2    #-1,r3
        bne     1b
        ldi:8   #0x7f,r0
        and     r0,r1
        bne     9f
        ldi:32  #MESSAGE+6,r12
        ldub    @r12,r9                 /* r9 = sector */
        cmp     #1,r9
        bhi     9f
        add     #1,r12
        ldub    @r12,r8                 /* r8 = slot in it */

        ldi:32  #QUIET,r12
        call    @r12
        ldi:32  #WRITING,r12
        call    @r12
        ldi:32  #CACHE_OFF,r12
        call    @r12
        ldi:32  #STORED,r1
        ldi:32  #IMAGE,r2
        ldi:32  #BOTH,r3
2:      ld      @r1,r0
        add     #4,r1
        st      r0,@r2
        add     #4,r2
        add2    #-4,r3
        bne     2b
        ldi:32  #SIZE,r0
        mul     r0,r8
        mov     mdl,r2
        mov     r9,r0
        lsl     #15,r0
        lsl     #1,r0
        add     r0,r2
        ldi:32  #IMAGE,r0
        add     r0,r2
        call    copy
        ldi:32  #CACHE_ON,r12
        call    @r12
        mov     r9,r4
        ldi:32  #SAVE,r12
        call    @r12

        lsl     #7,r9
        or      r9,r8                   /* the slot, 0-255 */
        ldi:32  #CURRENT,r12
        ldub    @r12,r1
        lsl     #3,r1
        add     #1,r12
        ldub    @r12,r0
        or      r0,r1
        lsl     #2,r1
        add     #1,r12
        ldub    @r12,r0
        or      r0,r1
        cmp     r1,r8
        bne     4f
        ldi:32  #MODE,r12
        ldub    @r12,r0
        cmp     #0,r0
        beq     3f
        mov     r8,r4
        ldi:32  #JUMP,r12
        call    @r12
        bra     4f
3:      ldi:32  #ASIDE,r2
        call    copy
4:      ldi:8   #0x12,r4                /* the message of the STORE button */
        ldi:32  #SHOW,r12
        call    @r12
9:      ld      @r15+,rp
        ldm1    (r8,r9)
        ret

/* The received setup to r2. */
copy:   ldi:32  #MESSAGE+8,r1
        ldi:32  #SIZE,r3
5:      ldub    @r1,r0
        add     #1,r1
        stb     r0,@r2
        add     #1,r2
        add2    #-1,r3
        bne     5b
        ret

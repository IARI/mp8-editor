/* Answers requests from the PC. Fujitsu FR60, big endian; GNU as for fr30-elf.
 *
 * Requests (7D = the SysEx ID for private use; Kawai's firmware ignores it):
 *   F0 7D 4D 50 38 01 <address, 5 x 7 bit> <length, 2 x 7 bit> F7    read memory
 *   F0 7D 4D 50 38 02 00 F7                                          send Dump Current
 *   F0 7D 4D 50 38 02 01 F7                                          send Dump All Setup
 *   F0 7D 4D 50 38 03 ...                                            restart, see restart.s
 *   F0 7D 4D 50 38 04 ...                                            store settings, see settings.s
 *   F0 7D 4D 50 38 05 ...                                            store a setup, see store.s
 *   F0 7D 4D 50 38 06 ...                                            foot switch, see remote.s
 *   F0 7D 4D 50 38 07 ...                                            reports, see report.s
 *   F0 7D 4D 50 38 08 ...                                            play a setup, see play.s
 *
 * Answer to 01:
 *   F0 7D 4D 50 38 11 <address> <length> <data, 8-in-7 packed> <checksum> F7
 * The 7-bit sum of everything between 11 and F7 (11 not included) is zero.
 * Dumps are sent by Kawai's own code, exactly as from the panel. In V2.15Y, "02 00" hangs the MP8
 * (it called that code two bytes too late), so the editor doesn't use these two requests.
 *
 * Nothing in this file writes to flash. Only 0x700000-0x7FFFFF (flash) and 0xE00000-0xFFFFFF (RAM) can be
 * read, as reading hardware registers can have side effects.
 *
 * Called from the end of the SysEx handler at 0xFCCBC0, in the main loop, for every message whose
 * ID (r4) is not 40, 7E or 7F. r5 = address of the receiver state byte.
 */
        .equ    MESSAGE,  0xe15b84      /* received SysEx, from F0 */
        .equ    LENGTH,   0xe15b78      /* its length including F7, 16 bit */
        .equ    CHANNEL,  0xe15855
        .equ    STATUS_A, 0xe00486      /* running status of the two outputs */
        .equ    STATUS_B, 0xe0007c
        .equ    SEND,     0xfcca56      /* sends the byte in r4 to the selected output */
        .equ    DUMP_CURRENT, 0xfcb246
        .equ    DUMP_ALL,     0xfcb2d0
        .equ    RESTART,  0xfedb00      /* restart.s */
        .equ    SETTINGS, 0xfedc00      /* settings.s */
        .equ    STORE,    0xfee100      /* store.s */
        .equ    REMOTE,   0xfee000      /* remote.s */
        .equ    REPORTS,  0xfee360      /* report.s */
        .equ    PLAY,     0xfee600      /* play.s */
        .equ    SHOW,     0xfb7e58      /* shows message r4, then redraws the screen */

        .text
        .org    0
hook:   st      rp,@-r15
        ldi:8   #0x41,r0                /* as before: ID 41 leaves the state alone */
        cmp     r0,r4
        beq     1f
        ldi:8   #0,r0
        stb     r0,@r5
        ldi:8   #0x7d,r0
        cmp     r0,r4
        bne     1f
        call    request
1:      ld      @r15+,rp
        ret

request:
        stm1    (r8,r9,r10,r11)
        st      rp,@-r15
        ldi:32  #MESSAGE,r8
        ldi:8   #2,r13
        ldub    @(r13,r8),r0
        ldi:8   #0x4d,r1
        cmp     r1,r0
        bne     done
        ldi:8   #3,r13
        ldub    @(r13,r8),r0
        ldi:8   #0x50,r1
        cmp     r1,r0
        bne     done
        ldi:8   #4,r13
        ldub    @(r13,r8),r0
        ldi:8   #0x38,r1
        cmp     r1,r0
        bne     done
        ldi:32  #LENGTH,r12
        lduh    @r12,r2
        ldi:8   #5,r13
        ldub    @(r13,r8),r0
        cmp     #1,r0
        beq     read
        cmp     #2,r0
        beq     dump
        ldi:32  #RESTART,r12
        cmp     #3,r0
        beq     2f
        ldi:32  #SETTINGS,r12
        cmp     #4,r0
        beq     2f
        ldi:32  #STORE,r12
        cmp     #5,r0
        beq     2f
        ldi:32  #REMOTE,r12
        cmp     #6,r0
        beq     2f
        ldi:32  #REPORTS,r12
        cmp     #7,r0
        beq     2f
        ldi:32  #PLAY,r12
        cmp     #8,r0
        bne     done
2:      call    @r12
        bra     done

dump:   cmp     #8,r2
        bne     done
        ldi:8   #6,r13
        ldub    @(r13,r8),r0
        ldi:32  #CHANNEL,r12
        ldub    @r12,r4
        cmp     #0,r0
        beq     current
        cmp     #1,r0
        bne     done
        ldi:32  #DUMP_ALL,r12
        call    @r12
        ldi:8   #10,r4
        ldi:32  #SHOW,r12
        call    @r12
        bra     done
current:
        ldi:32  #DUMP_CURRENT,r12
        call    @r12
done:   ld      @r15+,rp
        ldm1    (r8,r9,r10,r11)
        ret

read:   cmp     #14,r2
        bne     done
        /* r9 = address, r11 = length */
        ldi:8   #0,r9
        ldi:8   #6,r13
2:      ldub    @(r13,r8),r0
        lsl     #7,r9
        or      r0,r9
        add     #1,r13
        cmp     #11,r13
        bne     2b
        ldub    @(r13,r8),r11
        lsl     #7,r11
        add     #1,r13
        ldub    @(r13,r8),r0
        or      r0,r11
        cmp     #0,r11
        beq     done
        mov     r9,r4
        call    readable
        cmp     #0,r4
        beq     done
        mov     r9,r4
        add     r11,r4
        add2    #-1,r4
        call    readable
        cmp     #0,r4
        beq     done

        ldi:8   #0,r0
        ldi:32  #STATUS_A,r12
        stb     r0,@r12
        ldi:32  #STATUS_B,r12
        stb     r0,@r12
        ldi:8   #0xf0,r4
        call    send
        ldi:8   #0x7d,r4
        call    send
        ldi:8   #0x4d,r4
        call    send
        ldi:8   #0x50,r4
        call    send
        ldi:8   #0x38,r4
        call    send
        ldi:8   #0x11,r4
        call    send
        ldi:8   #0,r10                  /* r10 = sum */
        add     #6,r8                   /* echo address and length */
        ldi:8   #7,r0
        st      r0,@-r15
3:      ldub    @r8,r4
        add     #1,r8
        call    sumsend
        ld      @r15,r0
        add2    #-1,r0
        st      r0,@r15
        bne     3b                      /* st leaves the flags alone */
        ld      @r15+,r0

group:  mov     r11,r8                  /* r8 = bytes in this group */
        cmp     #7,r8
        bls     4f
        ldi:8   #7,r8
4:      /* first the high bits, first byte in bit 6 */
        ldi:8   #0,r4
        ldi:8   #0,r13
5:      lsl     #1,r4
        cmp     r8,r13
        bnc     6f
        ldub    @(r13,r9),r0
        lsr     #7,r0
        or      r0,r4
6:      add     #1,r13
        cmp     #7,r13
        bne     5b
        call    sumsend
        sub     r8,r11
7:      ldub    @r9,r4
        add     #1,r9
        ldi:8   #0x7f,r0
        and     r0,r4
        call    sumsend
        add2    #-1,r8
        bne     7b
        cmp     #0,r11
        bne     group

        ldi:8   #0,r4
        sub     r10,r4
        ldi:8   #0x7f,r0
        and     r0,r4
        call    send
        ldi:8   #0xf7,r4
        call    send
        bra     done

sumsend:
        add     r4,r10
send:   ldi:32  #SEND,r12
        jmp     @r12

/* r4 = 1 if the address in r4 may be read, else 0 */
readable:
        ldi:8   #20,r0
        lsr     r0,r4
        cmp     #7,r4
        beq     8f
        cmp     #14,r4
        beq     8f
        cmp     #15,r4
        beq     8f
        ldi:8   #0,r4
        ret
8:      ldi:8   #1,r4
        ret

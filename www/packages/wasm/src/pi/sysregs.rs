use super::decode::SysReg;

pub const MIDR_EL1: SysReg = SysReg::new(3, 0, 0, 0, 0);
pub const MPIDR_EL1: SysReg = SysReg::new(3, 0, 0, 0, 5);
pub const REVIDR_EL1: SysReg = SysReg::new(3, 0, 0, 0, 6);
pub const ID_AA64PFR0_EL1: SysReg = SysReg::new(3, 0, 0, 4, 0);
pub const ID_AA64PFR1_EL1: SysReg = SysReg::new(3, 0, 0, 4, 1);
pub const ID_AA64DFR0_EL1: SysReg = SysReg::new(3, 0, 0, 5, 0);
pub const ID_AA64ISAR0_EL1: SysReg = SysReg::new(3, 0, 0, 6, 0);
pub const ID_AA64ISAR1_EL1: SysReg = SysReg::new(3, 0, 0, 6, 1);
pub const ID_AA64MMFR0_EL1: SysReg = SysReg::new(3, 0, 0, 7, 0);
pub const ID_AA64MMFR1_EL1: SysReg = SysReg::new(3, 0, 0, 7, 1);
pub const ID_AA64MMFR2_EL1: SysReg = SysReg::new(3, 0, 0, 7, 2);
pub const CCSIDR_EL1: SysReg = SysReg::new(3, 1, 0, 0, 0);
pub const CLIDR_EL1: SysReg = SysReg::new(3, 1, 0, 0, 1);
pub const CSSELR_EL1: SysReg = SysReg::new(3, 2, 0, 0, 0);
pub const CTR_EL0: SysReg = SysReg::new(3, 3, 0, 0, 1);
pub const DCZID_EL0: SysReg = SysReg::new(3, 3, 0, 0, 7);
pub const VPIDR_EL2: SysReg = SysReg::new(3, 4, 0, 0, 0);
pub const VMPIDR_EL2: SysReg = SysReg::new(3, 4, 0, 0, 5);
pub const SCTLR_EL1: SysReg = SysReg::new(3, 0, 1, 0, 0);
pub const ACTLR_EL1: SysReg = SysReg::new(3, 0, 1, 0, 1);
pub const CPACR_EL1: SysReg = SysReg::new(3, 0, 1, 0, 2);
pub const SCTLR_EL2: SysReg = SysReg::new(3, 4, 1, 0, 0);
pub const ACTLR_EL2: SysReg = SysReg::new(3, 4, 1, 0, 1);
pub const HCR_EL2: SysReg = SysReg::new(3, 4, 1, 1, 0);
pub const MDCR_EL2: SysReg = SysReg::new(3, 4, 1, 1, 1);
pub const CPTR_EL2: SysReg = SysReg::new(3, 4, 1, 1, 2);
pub const HSTR_EL2: SysReg = SysReg::new(3, 4, 1, 1, 3);
pub const HACR_EL2: SysReg = SysReg::new(3, 4, 1, 1, 7);
pub const SCTLR_EL3: SysReg = SysReg::new(3, 6, 1, 0, 0);
pub const SCR_EL3: SysReg = SysReg::new(3, 6, 1, 1, 0);
pub const CPTR_EL3: SysReg = SysReg::new(3, 6, 1, 1, 2);
pub const TTBR0_EL1: SysReg = SysReg::new(3, 0, 2, 0, 0);
pub const TTBR1_EL1: SysReg = SysReg::new(3, 0, 2, 0, 1);
pub const TCR_EL1: SysReg = SysReg::new(3, 0, 2, 0, 2);
pub const TTBR0_EL2: SysReg = SysReg::new(3, 4, 2, 0, 0);
pub const TCR_EL2: SysReg = SysReg::new(3, 4, 2, 0, 2);
pub const VTTBR_EL2: SysReg = SysReg::new(3, 4, 2, 1, 0);
pub const VTCR_EL2: SysReg = SysReg::new(3, 4, 2, 1, 2);
pub const TTBR0_EL3: SysReg = SysReg::new(3, 6, 2, 0, 0);
pub const TCR_EL3: SysReg = SysReg::new(3, 6, 2, 0, 2);
pub const SPSR_EL1: SysReg = SysReg::new(3, 0, 4, 0, 0);
pub const ELR_EL1: SysReg = SysReg::new(3, 0, 4, 0, 1);
pub const SP_EL0: SysReg = SysReg::new(3, 0, 4, 1, 0);
pub const SPSEL: SysReg = SysReg::new(3, 0, 4, 2, 0);
pub const CURRENT_EL: SysReg = SysReg::new(3, 0, 4, 2, 2);
pub const PAN: SysReg = SysReg::new(3, 0, 4, 2, 3);
pub const UAO: SysReg = SysReg::new(3, 0, 4, 2, 4);
pub const NZCV: SysReg = SysReg::new(3, 3, 4, 2, 0);
pub const DAIF: SysReg = SysReg::new(3, 3, 4, 2, 1);
pub const DIT: SysReg = SysReg::new(3, 3, 4, 2, 5);
pub const FPCR: SysReg = SysReg::new(3, 3, 4, 4, 0);
pub const FPSR: SysReg = SysReg::new(3, 3, 4, 4, 1);
pub const SPSR_EL2: SysReg = SysReg::new(3, 4, 4, 0, 0);
pub const ELR_EL2: SysReg = SysReg::new(3, 4, 4, 0, 1);
pub const SP_EL1: SysReg = SysReg::new(3, 4, 4, 1, 0);
pub const SPSR_EL3: SysReg = SysReg::new(3, 6, 4, 0, 0);
pub const ELR_EL3: SysReg = SysReg::new(3, 6, 4, 0, 1);
pub const SP_EL2: SysReg = SysReg::new(3, 6, 4, 1, 0);
pub const AFSR0_EL1: SysReg = SysReg::new(3, 0, 5, 1, 0);
pub const AFSR1_EL1: SysReg = SysReg::new(3, 0, 5, 1, 1);
pub const ESR_EL1: SysReg = SysReg::new(3, 0, 5, 2, 0);
pub const ESR_EL2: SysReg = SysReg::new(3, 4, 5, 2, 0);
pub const ESR_EL3: SysReg = SysReg::new(3, 6, 5, 2, 0);
pub const FAR_EL1: SysReg = SysReg::new(3, 0, 6, 0, 0);
pub const FAR_EL2: SysReg = SysReg::new(3, 4, 6, 0, 0);
pub const HPFAR_EL2: SysReg = SysReg::new(3, 4, 6, 0, 4);
pub const FAR_EL3: SysReg = SysReg::new(3, 6, 6, 0, 0);
pub const PAR_EL1: SysReg = SysReg::new(3, 0, 7, 4, 0);
pub const MAIR_EL1: SysReg = SysReg::new(3, 0, 10, 2, 0);
pub const AMAIR_EL1: SysReg = SysReg::new(3, 0, 10, 3, 0);
pub const MAIR_EL2: SysReg = SysReg::new(3, 4, 10, 2, 0);
pub const MAIR_EL3: SysReg = SysReg::new(3, 6, 10, 2, 0);
pub const VBAR_EL1: SysReg = SysReg::new(3, 0, 12, 0, 0);
pub const ISR_EL1: SysReg = SysReg::new(3, 0, 12, 1, 0);
pub const VBAR_EL2: SysReg = SysReg::new(3, 4, 12, 0, 0);
pub const VBAR_EL3: SysReg = SysReg::new(3, 6, 12, 0, 0);
pub const CONTEXTIDR_EL1: SysReg = SysReg::new(3, 0, 13, 0, 1);
pub const TPIDR_EL1: SysReg = SysReg::new(3, 0, 13, 0, 4);
pub const TPIDR_EL0: SysReg = SysReg::new(3, 3, 13, 0, 2);
pub const TPIDRRO_EL0: SysReg = SysReg::new(3, 3, 13, 0, 3);
pub const TPIDR_EL2: SysReg = SysReg::new(3, 4, 13, 0, 2);
pub const TPIDR_EL3: SysReg = SysReg::new(3, 6, 13, 0, 2);
pub const CNTFRQ_EL0: SysReg = SysReg::new(3, 3, 14, 0, 0);
pub const CNTPCT_EL0: SysReg = SysReg::new(3, 3, 14, 0, 1);
pub const CNTVCT_EL0: SysReg = SysReg::new(3, 3, 14, 0, 2);
pub const CNTKCTL_EL1: SysReg = SysReg::new(3, 0, 14, 1, 0);
pub const CNTP_TVAL_EL0: SysReg = SysReg::new(3, 3, 14, 2, 0);
pub const CNTP_CTL_EL0: SysReg = SysReg::new(3, 3, 14, 2, 1);
pub const CNTP_CVAL_EL0: SysReg = SysReg::new(3, 3, 14, 2, 2);
pub const CNTV_TVAL_EL0: SysReg = SysReg::new(3, 3, 14, 3, 0);
pub const CNTV_CTL_EL0: SysReg = SysReg::new(3, 3, 14, 3, 1);
pub const CNTV_CVAL_EL0: SysReg = SysReg::new(3, 3, 14, 3, 2);
pub const CNTVOFF_EL2: SysReg = SysReg::new(3, 4, 14, 0, 3);
pub const CNTHCTL_EL2: SysReg = SysReg::new(3, 4, 14, 1, 0);
pub const CNTHP_TVAL_EL2: SysReg = SysReg::new(3, 4, 14, 2, 0);
pub const CNTHP_CTL_EL2: SysReg = SysReg::new(3, 4, 14, 2, 1);
pub const CNTHP_CVAL_EL2: SysReg = SysReg::new(3, 4, 14, 2, 2);
pub const MDSCR_EL1: SysReg = SysReg::new(2, 0, 0, 2, 2);
pub const OSLAR_EL1: SysReg = SysReg::new(2, 0, 1, 0, 4);
pub const OSDLR_EL1: SysReg = SysReg::new(2, 0, 1, 3, 4);

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Access {
    ReadWrite,
    ReadOnly,
    WriteOnly,
}

pub const NAMES: &[(SysReg, &str, Access)] = &[
    (MIDR_EL1, "MIDR_EL1", Access::ReadOnly),
    (MPIDR_EL1, "MPIDR_EL1", Access::ReadOnly),
    (REVIDR_EL1, "REVIDR_EL1", Access::ReadOnly),
    (ID_AA64PFR0_EL1, "ID_AA64PFR0_EL1", Access::ReadOnly),
    (ID_AA64PFR1_EL1, "ID_AA64PFR1_EL1", Access::ReadOnly),
    (ID_AA64DFR0_EL1, "ID_AA64DFR0_EL1", Access::ReadOnly),
    (ID_AA64ISAR0_EL1, "ID_AA64ISAR0_EL1", Access::ReadOnly),
    (ID_AA64ISAR1_EL1, "ID_AA64ISAR1_EL1", Access::ReadOnly),
    (ID_AA64MMFR0_EL1, "ID_AA64MMFR0_EL1", Access::ReadOnly),
    (ID_AA64MMFR1_EL1, "ID_AA64MMFR1_EL1", Access::ReadOnly),
    (ID_AA64MMFR2_EL1, "ID_AA64MMFR2_EL1", Access::ReadOnly),
    (CCSIDR_EL1, "CCSIDR_EL1", Access::ReadOnly),
    (CLIDR_EL1, "CLIDR_EL1", Access::ReadOnly),
    (CSSELR_EL1, "CSSELR_EL1", Access::ReadWrite),
    (CTR_EL0, "CTR_EL0", Access::ReadOnly),
    (DCZID_EL0, "DCZID_EL0", Access::ReadOnly),
    (VPIDR_EL2, "VPIDR_EL2", Access::ReadWrite),
    (VMPIDR_EL2, "VMPIDR_EL2", Access::ReadWrite),
    (SCTLR_EL1, "SCTLR_EL1", Access::ReadWrite),
    (ACTLR_EL1, "ACTLR_EL1", Access::ReadWrite),
    (CPACR_EL1, "CPACR_EL1", Access::ReadWrite),
    (SCTLR_EL2, "SCTLR_EL2", Access::ReadWrite),
    (ACTLR_EL2, "ACTLR_EL2", Access::ReadWrite),
    (HCR_EL2, "HCR_EL2", Access::ReadWrite),
    (MDCR_EL2, "MDCR_EL2", Access::ReadWrite),
    (CPTR_EL2, "CPTR_EL2", Access::ReadWrite),
    (HSTR_EL2, "HSTR_EL2", Access::ReadWrite),
    (HACR_EL2, "HACR_EL2", Access::ReadWrite),
    (SCTLR_EL3, "SCTLR_EL3", Access::ReadWrite),
    (SCR_EL3, "SCR_EL3", Access::ReadWrite),
    (CPTR_EL3, "CPTR_EL3", Access::ReadWrite),
    (TTBR0_EL1, "TTBR0_EL1", Access::ReadWrite),
    (TTBR1_EL1, "TTBR1_EL1", Access::ReadWrite),
    (TCR_EL1, "TCR_EL1", Access::ReadWrite),
    (TTBR0_EL2, "TTBR0_EL2", Access::ReadWrite),
    (TCR_EL2, "TCR_EL2", Access::ReadWrite),
    (VTTBR_EL2, "VTTBR_EL2", Access::ReadWrite),
    (VTCR_EL2, "VTCR_EL2", Access::ReadWrite),
    (TTBR0_EL3, "TTBR0_EL3", Access::ReadWrite),
    (TCR_EL3, "TCR_EL3", Access::ReadWrite),
    (SPSR_EL1, "SPSR_EL1", Access::ReadWrite),
    (ELR_EL1, "ELR_EL1", Access::ReadWrite),
    (SP_EL0, "SP_EL0", Access::ReadWrite),
    (SPSEL, "SPSel", Access::ReadWrite),
    (CURRENT_EL, "CurrentEL", Access::ReadOnly),
    (PAN, "PAN", Access::ReadWrite),
    (UAO, "UAO", Access::ReadWrite),
    (NZCV, "NZCV", Access::ReadWrite),
    (DAIF, "DAIF", Access::ReadWrite),
    (DIT, "DIT", Access::ReadWrite),
    (FPCR, "FPCR", Access::ReadWrite),
    (FPSR, "FPSR", Access::ReadWrite),
    (SPSR_EL2, "SPSR_EL2", Access::ReadWrite),
    (ELR_EL2, "ELR_EL2", Access::ReadWrite),
    (SP_EL1, "SP_EL1", Access::ReadWrite),
    (SPSR_EL3, "SPSR_EL3", Access::ReadWrite),
    (ELR_EL3, "ELR_EL3", Access::ReadWrite),
    (SP_EL2, "SP_EL2", Access::ReadWrite),
    (AFSR0_EL1, "AFSR0_EL1", Access::ReadWrite),
    (AFSR1_EL1, "AFSR1_EL1", Access::ReadWrite),
    (ESR_EL1, "ESR_EL1", Access::ReadWrite),
    (ESR_EL2, "ESR_EL2", Access::ReadWrite),
    (ESR_EL3, "ESR_EL3", Access::ReadWrite),
    (FAR_EL1, "FAR_EL1", Access::ReadWrite),
    (FAR_EL2, "FAR_EL2", Access::ReadWrite),
    (HPFAR_EL2, "HPFAR_EL2", Access::ReadWrite),
    (FAR_EL3, "FAR_EL3", Access::ReadWrite),
    (PAR_EL1, "PAR_EL1", Access::ReadWrite),
    (MAIR_EL1, "MAIR_EL1", Access::ReadWrite),
    (AMAIR_EL1, "AMAIR_EL1", Access::ReadWrite),
    (MAIR_EL2, "MAIR_EL2", Access::ReadWrite),
    (MAIR_EL3, "MAIR_EL3", Access::ReadWrite),
    (VBAR_EL1, "VBAR_EL1", Access::ReadWrite),
    (ISR_EL1, "ISR_EL1", Access::ReadOnly),
    (VBAR_EL2, "VBAR_EL2", Access::ReadWrite),
    (VBAR_EL3, "VBAR_EL3", Access::ReadWrite),
    (CONTEXTIDR_EL1, "CONTEXTIDR_EL1", Access::ReadWrite),
    (TPIDR_EL1, "TPIDR_EL1", Access::ReadWrite),
    (TPIDR_EL0, "TPIDR_EL0", Access::ReadWrite),
    (TPIDRRO_EL0, "TPIDRRO_EL0", Access::ReadWrite),
    (TPIDR_EL2, "TPIDR_EL2", Access::ReadWrite),
    (TPIDR_EL3, "TPIDR_EL3", Access::ReadWrite),
    (CNTFRQ_EL0, "CNTFRQ_EL0", Access::ReadWrite),
    (CNTPCT_EL0, "CNTPCT_EL0", Access::ReadOnly),
    (CNTVCT_EL0, "CNTVCT_EL0", Access::ReadOnly),
    (CNTKCTL_EL1, "CNTKCTL_EL1", Access::ReadWrite),
    (CNTP_TVAL_EL0, "CNTP_TVAL_EL0", Access::ReadWrite),
    (CNTP_CTL_EL0, "CNTP_CTL_EL0", Access::ReadWrite),
    (CNTP_CVAL_EL0, "CNTP_CVAL_EL0", Access::ReadWrite),
    (CNTV_TVAL_EL0, "CNTV_TVAL_EL0", Access::ReadWrite),
    (CNTV_CTL_EL0, "CNTV_CTL_EL0", Access::ReadWrite),
    (CNTV_CVAL_EL0, "CNTV_CVAL_EL0", Access::ReadWrite),
    (CNTVOFF_EL2, "CNTVOFF_EL2", Access::ReadWrite),
    (CNTHCTL_EL2, "CNTHCTL_EL2", Access::ReadWrite),
    (CNTHP_TVAL_EL2, "CNTHP_TVAL_EL2", Access::ReadWrite),
    (CNTHP_CTL_EL2, "CNTHP_CTL_EL2", Access::ReadWrite),
    (CNTHP_CVAL_EL2, "CNTHP_CVAL_EL2", Access::ReadWrite),
    (MDSCR_EL1, "MDSCR_EL1", Access::ReadWrite),
    (OSLAR_EL1, "OSLAR_EL1", Access::WriteOnly),
    (OSDLR_EL1, "OSDLR_EL1", Access::ReadWrite),
];

pub fn name(reg: SysReg, read: bool) -> String {
    let known = NAMES.iter().find(|(r, _, access)| {
        *r == reg
            && match access {
                Access::ReadWrite => true,
                Access::ReadOnly => read,
                Access::WriteOnly => !read,
            }
    });
    match known {
        Some((_, name, _)) => (*name).to_string(),
        None => format!(
            "S{}_{}_C{}_C{}_{}",
            reg.op0(),
            reg.op1(),
            reg.crn(),
            reg.crm(),
            reg.op2()
        ),
    }
}

pub struct SysOp {
    pub group: &'static str,
    pub name: &'static str,
    pub op1: u8,
    pub crn: u8,
    pub crm: u8,
    pub op2: u8,
    pub takes_register: bool,
}

const fn op(
    group: &'static str,
    name: &'static str,
    op1: u8,
    crn: u8,
    crm: u8,
    op2: u8,
    takes_register: bool,
) -> SysOp {
    SysOp {
        group,
        name,
        op1,
        crn,
        crm,
        op2,
        takes_register,
    }
}

pub const SYS_OPS: &[SysOp] = &[
    op("ic", "ialluis", 0, 7, 1, 0, false),
    op("ic", "iallu", 0, 7, 5, 0, false),
    op("ic", "ivau", 3, 7, 5, 1, true),
    op("dc", "ivac", 0, 7, 6, 1, true),
    op("dc", "isw", 0, 7, 6, 2, true),
    op("dc", "csw", 0, 7, 10, 2, true),
    op("dc", "cisw", 0, 7, 14, 2, true),
    op("dc", "zva", 3, 7, 4, 1, true),
    op("dc", "cvac", 3, 7, 10, 1, true),
    op("dc", "cvau", 3, 7, 11, 1, true),
    op("dc", "cvap", 3, 7, 12, 1, true),
    op("dc", "civac", 3, 7, 14, 1, true),
    op("at", "s1e1r", 0, 7, 8, 0, true),
    op("at", "s1e1w", 0, 7, 8, 1, true),
    op("at", "s1e0r", 0, 7, 8, 2, true),
    op("at", "s1e0w", 0, 7, 8, 3, true),
    op("at", "s1e1rp", 0, 7, 9, 0, true),
    op("at", "s1e1wp", 0, 7, 9, 1, true),
    op("at", "s1e2r", 4, 7, 8, 0, true),
    op("at", "s1e2w", 4, 7, 8, 1, true),
    op("at", "s12e1r", 4, 7, 8, 4, true),
    op("at", "s12e1w", 4, 7, 8, 5, true),
    op("at", "s12e0r", 4, 7, 8, 6, true),
    op("at", "s12e0w", 4, 7, 8, 7, true),
    op("at", "s1e3r", 6, 7, 8, 0, true),
    op("at", "s1e3w", 6, 7, 8, 1, true),
    op("tlbi", "vmalle1is", 0, 8, 3, 0, false),
    op("tlbi", "vae1is", 0, 8, 3, 1, true),
    op("tlbi", "aside1is", 0, 8, 3, 2, true),
    op("tlbi", "vaae1is", 0, 8, 3, 3, true),
    op("tlbi", "vale1is", 0, 8, 3, 5, true),
    op("tlbi", "vaale1is", 0, 8, 3, 7, true),
    op("tlbi", "vmalle1", 0, 8, 7, 0, false),
    op("tlbi", "vae1", 0, 8, 7, 1, true),
    op("tlbi", "aside1", 0, 8, 7, 2, true),
    op("tlbi", "vaae1", 0, 8, 7, 3, true),
    op("tlbi", "vale1", 0, 8, 7, 5, true),
    op("tlbi", "vaale1", 0, 8, 7, 7, true),
    op("tlbi", "ipas2e1is", 4, 8, 0, 1, true),
    op("tlbi", "ipas2le1is", 4, 8, 0, 5, true),
    op("tlbi", "ipas2e1", 4, 8, 4, 1, true),
    op("tlbi", "ipas2le1", 4, 8, 4, 5, true),
    op("tlbi", "alle2is", 4, 8, 3, 0, false),
    op("tlbi", "vae2is", 4, 8, 3, 1, true),
    op("tlbi", "alle1is", 4, 8, 3, 4, false),
    op("tlbi", "vale2is", 4, 8, 3, 5, true),
    op("tlbi", "vmalls12e1is", 4, 8, 3, 6, false),
    op("tlbi", "alle2", 4, 8, 7, 0, false),
    op("tlbi", "vae2", 4, 8, 7, 1, true),
    op("tlbi", "alle1", 4, 8, 7, 4, false),
    op("tlbi", "vale2", 4, 8, 7, 5, true),
    op("tlbi", "vmalls12e1", 4, 8, 7, 6, false),
    op("tlbi", "alle3is", 6, 8, 3, 0, false),
    op("tlbi", "vae3is", 6, 8, 3, 1, true),
    op("tlbi", "vale3is", 6, 8, 3, 5, true),
    op("tlbi", "alle3", 6, 8, 7, 0, false),
    op("tlbi", "vae3", 6, 8, 7, 1, true),
    op("tlbi", "vale3", 6, 8, 7, 5, true),
];

pub fn sys_op(op1: u8, crn: u8, crm: u8, op2: u8) -> Option<&'static SysOp> {
    SYS_OPS
        .iter()
        .find(|s| s.op1 == op1 && s.crn == crn && s.crm == crm && s.op2 == op2)
}

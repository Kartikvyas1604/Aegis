/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/aegis_vault.json`.
 */
export type AegisVault = {
  "address": "3SbwCGSpQCBDMMcDi7iQNb3ET3uh7eZhb4pv62w76X5t",
  "metadata": {
    "name": "aegisVault",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "AEGIS hardware-enclave transaction firewall — flash-guard atomic swap vault"
  },
  "instructions": [
    {
      "name": "beginGuardedSwap",
      "docs": [
        "Flash-guard step 2 — opens the guarded swap inside a single atomic",
        "transaction.",
        "",
        "ix[0] must be the verifying precompile (Ed25519 attestation for",
        "autonomous mode, Secp256r1 hardware co-sign for hardware mode) and",
        "`finalize_guarded_swap` MUST exist later in this exact transaction —",
        "verified via the anti-theft introspection (spec §2).",
        "",
        "Autonomous mode enforces every policy + the immutable hourly hard cap",
        "from the oracle's live CoinGecko attestation; ANY violation reverts",
        "with `HardwareBiometricRequired` (fail-closed, spec rule 6). Hardware",
        "mode requires the owner's biometric signature over the exact 128-byte",
        "canonical intent."
      ],
      "discriminator": [
        231,
        71,
        254,
        21,
        53,
        143,
        117,
        170
      ],
      "accounts": [
        {
          "name": "executor",
          "docs": [
            "Whoever drives the swap — pays the tx fee, no special privileges."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault.owner",
                "account": "aegisVault"
              }
            ]
          }
        },
        {
          "name": "vaultQuoteAta",
          "docs": [
            "Vault-owned quote ATA — funds leave it exactly once, into the escrow."
          ],
          "writable": true
        },
        {
          "name": "executorQuoteAta",
          "docs": [
            "Executor escrow: an EMPTY dedicated quote token account owned by the",
            "executor (not the wallet's main balance account — it must be fresh so",
            "finalize can prove nothing vault-owned remains)."
          ],
          "writable": true
        },
        {
          "name": "vaultDestAta",
          "docs": [
            "Payout target: vault-owned ATA for the target mint (created ahead of",
            "the swap by whoever runs it). The mint itself is re-checked in the",
            "instruction body against the `target_mint` argument."
          ],
          "writable": true
        },
        {
          "name": "targetMint",
          "docs": [
            "The swap's target token mint."
          ]
        },
        {
          "name": "instructionsSysvar",
          "docs": [
            "Read-only introspection of every instruction in this transaction."
          ],
          "address": "Sysvar1nstructions1111111111111111111111111"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amountIn",
          "type": "u64"
        },
        {
          "name": "minOut",
          "type": "u64"
        },
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "expiresAtTs",
          "type": "i64"
        },
        {
          "name": "mode",
          "type": "u8"
        }
      ]
    },
    {
      "name": "depositQuote",
      "docs": [
        "Owner deposits quote tokens into the vault-owned ATA."
      ],
      "discriminator": [
        117,
        189,
        114,
        160,
        243,
        50,
        163,
        104
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "vaultQuoteAta",
          "docs": [
            "Vault-owned quote ATA (PDA of the vault)."
          ],
          "writable": true
        },
        {
          "name": "ownerQuoteAta",
          "docs": [
            "The owner's own quote ATA (source of deposit / destination of withdraw)."
          ],
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "finalizeGuardedSwap",
      "docs": [
        "Flash-guard step 4 — settles the swap leg and reverts the ENTIRE",
        "transaction unless the vault-owned destination ATA received at least",
        "`min_out` tokens AND the executor escrow is completely empty (every",
        "skim attempt dies here, spec §2)."
      ],
      "discriminator": [
        47,
        53,
        0,
        232,
        86,
        17,
        127,
        163
      ],
      "accounts": [
        {
          "name": "executor",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault.owner",
                "account": "aegisVault"
              }
            ]
          }
        },
        {
          "name": "vaultDestAta",
          "docs": [
            "Must be the vault-owned ATA for the mint recorded at begin."
          ],
          "writable": true
        },
        {
          "name": "executorQuoteAta",
          "docs": [
            "The escrow from begin — must be empty by finalize."
          ],
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "initializeVault",
      "docs": [
        "Deploys and funds the firewall: creates the vault PDA + its quote ATA",
        "and records the immutable hourly hard cap (owner-set, spec rule 5)."
      ],
      "discriminator": [
        48,
        191,
        163,
        44,
        71,
        129,
        63,
        164
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "quoteMint"
        },
        {
          "name": "vaultQuoteAta",
          "docs": [
            "Vault-owned quote ATA — all guarded funds live here."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vault"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "quoteMint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "hardwarePubkey",
          "type": {
            "array": [
              "u8",
              33
            ]
          }
        },
        {
          "name": "attestationOracle",
          "type": "pubkey"
        },
        {
          "name": "hardCapQuotePerHour",
          "type": "u64"
        },
        {
          "name": "maxAutonomousUsdPerHourE6",
          "type": "u64"
        },
        {
          "name": "minPoolLiquidityUsdE6",
          "type": "u64"
        },
        {
          "name": "maxTop10HolderBps",
          "type": "u16"
        },
        {
          "name": "blockMintable",
          "type": "bool"
        },
        {
          "name": "blockFreezable",
          "type": "bool"
        }
      ]
    },
    {
      "name": "setAttestationOracle",
      "docs": [
        "Owner-only oracle rotation (e.g. proxy rekey). Note: rotating the",
        "oracle cannot bypass policy caps — attestations are still checked",
        "against every policy value onchain."
      ],
      "discriminator": [
        8,
        97,
        73,
        135,
        10,
        155,
        149,
        65
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "oracle",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setHardwarePubkey",
      "docs": [
        "Owner-only hardware key rotation (e.g. new phone)."
      ],
      "discriminator": [
        236,
        213,
        131,
        201,
        218,
        2,
        13,
        144
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "hardwarePubkey",
          "type": {
            "array": [
              "u8",
              33
            ]
          }
        }
      ]
    },
    {
      "name": "setPolicy",
      "docs": [
        "Owner-only policy update. The hourly hard cap is deliberately NOT",
        "updatable — it is set once at initialization (spec rule 5)."
      ],
      "discriminator": [
        40,
        133,
        12,
        157,
        235,
        202,
        2,
        132
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "maxAutonomousUsdPerHourE6",
          "type": "u64"
        },
        {
          "name": "minPoolLiquidityUsdE6",
          "type": "u64"
        },
        {
          "name": "maxTop10HolderBps",
          "type": "u16"
        },
        {
          "name": "blockMintable",
          "type": "bool"
        },
        {
          "name": "blockFreezable",
          "type": "bool"
        }
      ]
    },
    {
      "name": "withdrawQuote",
      "docs": [
        "Owner-only withdrawal — the ONLY path out of the vault (no admin rug,",
        "spec rule 5). Blocked while a guarded swap is pending."
      ],
      "discriminator": [
        209,
        209,
        177,
        248,
        7,
        105,
        157,
        66
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "vaultQuoteAta",
          "docs": [
            "Vault-owned quote ATA (PDA of the vault)."
          ],
          "writable": true
        },
        {
          "name": "ownerQuoteAta",
          "docs": [
            "The owner's own quote ATA (source of deposit / destination of withdraw)."
          ],
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "aegisVault",
      "discriminator": [
        48,
        225,
        242,
        217,
        211,
        213,
        154,
        158
      ]
    }
  ],
  "errors": [
    {
      "code": 12000,
      "name": "alreadyInitialized",
      "msg": "Vault is already initialized for this owner"
    },
    {
      "code": 12001,
      "name": "notInitialized",
      "msg": "Vault account has not been initialized"
    },
    {
      "code": 12002,
      "name": "unauthorizedOwner",
      "msg": "Only the vault owner may perform this action"
    },
    {
      "code": 12003,
      "name": "invalidHardwareKeyLength",
      "msg": "Hardware public key must be exactly 33 bytes (compressed P-256 point)"
    },
    {
      "code": 12004,
      "name": "hardwareKeyMismatch",
      "msg": "Secp256r1SigVerify precompile signature does not match the vault hardware key"
    },
    {
      "code": 12005,
      "name": "intentMismatch",
      "msg": "Secp256r1SigVerify message bytes do not match the canonical co-sign intent"
    },
    {
      "code": 12006,
      "name": "oracleKeyMismatch",
      "msg": "Ed25519 precompile signature is not from the registered attestation oracle"
    },
    {
      "code": 12007,
      "name": "attestationExpired",
      "msg": "RiskAttestation has expired (older than the 30s fail-closed window)"
    },
    {
      "code": 12008,
      "name": "invalidAttestationLength",
      "msg": "RiskAttestation must be exactly 94 bytes"
    },
    {
      "code": 12009,
      "name": "attestationVaultMismatch",
      "msg": "RiskAttestation vault field does not match this vault PDA"
    },
    {
      "code": 12010,
      "name": "attestationMintMismatch",
      "msg": "RiskAttestation token mint does not match the swap target"
    },
    {
      "code": 12016,
      "name": "hardwareBiometricRequired",
      "msg": "Autonomous trade blocked onchain — live hardware biometric co-sign required"
    },
    {
      "code": 12017,
      "name": "overAutonomousUsdCap",
      "msg": "Autonomous trade exceeds the policy max-autonomous-USD-per-hour cap"
    },
    {
      "code": 12018,
      "name": "overHardCap",
      "msg": "Autonomous trade exceeds the immutable hard_cap_quote_per_hour"
    },
    {
      "code": 12019,
      "name": "insufficientPoolLiquidity",
      "msg": "Token pool liquidity is below the policy minimum"
    },
    {
      "code": 12020,
      "name": "holderConcentrationTooHigh",
      "msg": "Top-10 holder concentration exceeds the policy maximum"
    },
    {
      "code": 12021,
      "name": "mintableTokenBlocked",
      "msg": "Token mint authority is active and policy blocks mintable tokens"
    },
    {
      "code": 12022,
      "name": "freezableTokenBlocked",
      "msg": "Token freeze authority is active and policy blocks freezable tokens"
    },
    {
      "code": 12023,
      "name": "honeypotBlocked",
      "msg": "CoinGecko honeypot flag set — token is not sellable"
    },
    {
      "code": 12024,
      "name": "invalidNonce",
      "msg": "Nonce replay detected — replaying the same swap nonce is forbidden"
    },
    {
      "code": 12025,
      "name": "missingFinalizeIx",
      "msg": "finalize_guarded_swap must be present later in this exact transaction"
    },
    {
      "code": 12032,
      "name": "missingPrecompileIx",
      "msg": "No precompile verification instruction found immediately before this instruction"
    },
    {
      "code": 12033,
      "name": "invalidPrecompileProgram",
      "msg": "The preceding instruction is not a Secp256r1/Ed25519 signature-verify precompile"
    },
    {
      "code": 12034,
      "name": "invalidPrecompileData",
      "msg": "Precompile instruction data is malformed (offsets, indices or bounds)"
    },
    {
      "code": 12035,
      "name": "underMinimumOut",
      "msg": "Swap produced fewer destination tokens than the guaranteed minimum out"
    },
    {
      "code": 12036,
      "name": "swapStillPending",
      "msg": "A guarded swap is already pending on this vault"
    },
    {
      "code": 12037,
      "name": "noPendingSwap",
      "msg": "No guarded swap is pending on this vault"
    },
    {
      "code": 12038,
      "name": "destAtaMismatch",
      "msg": "The destination token account is not a vault-owned ATA for the target mint"
    },
    {
      "code": 12039,
      "name": "escrowNotEmpty",
      "msg": "Executor escrow token account is not empty — vault funds could be skimmed"
    },
    {
      "code": 12040,
      "name": "executorQuoteRemainder",
      "msg": "Executor escrow still holds quote tokens after the swap — remainder not swept"
    },
    {
      "code": 12041,
      "name": "withdrawExceedsBalance",
      "msg": "Withdrawal exceeds the vault quote balance"
    },
    {
      "code": 12144,
      "name": "invalidMode",
      "msg": "Unknown swap mode (0 = autonomous attestation, 1 = hardware biometric)"
    },
    {
      "code": 12145,
      "name": "insufficientVaultBalance",
      "msg": "Requested quote amount exceeds the vault balance"
    },
    {
      "code": 12146,
      "name": "withdrawDuringPendingSwap",
      "msg": "Withdrawals are blocked while a guarded swap is pending"
    }
  ],
  "types": [
    {
      "name": "aegisVault",
      "docs": [
        "* The vault PDA — the entire non-custodial firewall state for one wallet.\n *\n * Seeds: `[\"vault\", owner]`. The owner is the MWA (mobile wallet adapter)\n * account. Funds live in vault-owned ATAs; only `withdraw_quote` returns them\n * to the owner, so there is no admin rug path (spec rule 5)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "docs": [
              "MWA owner — the only account allowed to withdraw or change policy."
            ],
            "type": "pubkey"
          },
          {
            "name": "quoteMint",
            "docs": [
              "Quote SPL mint the vault holds (e.g. devnet aUSDC from the AMM faucet)."
            ],
            "type": "pubkey"
          },
          {
            "name": "quoteDecimals",
            "docs": [
              "Decimals of the quote mint (cached for USD math)."
            ],
            "type": "u8"
          },
          {
            "name": "hardwarePubkey",
            "docs": [
              "33-byte compressed P-256 public key from the Android hardware enclave."
            ],
            "type": {
              "array": [
                "u8",
                33
              ]
            }
          },
          {
            "name": "attestationOracle",
            "docs": [
              "Ed25519 oracle that signs RiskAttestations (the aegis-proxy oracle)."
            ],
            "type": "pubkey"
          },
          {
            "name": "hardCapQuotePerHour",
            "docs": [
              "Immutable max quote raw units the bot may deploy per rolling hour.",
              "NOT bypassable by the oracle — exceeding it requires a live Secp256r1",
              "hardware signature (spec rule 5)."
            ],
            "type": "u64"
          },
          {
            "name": "maxAutonomousUsdPerHourE6",
            "docs": [
              "Policy: max USD per hour the agent may deploy autonomously (u6 fixed)."
            ],
            "type": "u64"
          },
          {
            "name": "minPoolLiquidityUsdE6",
            "docs": [
              "Policy: minimum pool liquidity USD (u6 fixed) for autonomous swaps."
            ],
            "type": "u64"
          },
          {
            "name": "maxTop10HolderBps",
            "docs": [
              "Policy: max top-10 holder concentration in basis points."
            ],
            "type": "u16"
          },
          {
            "name": "blockMintable",
            "docs": [
              "Policy: block tokens with an active mint authority."
            ],
            "type": "bool"
          },
          {
            "name": "blockFreezable",
            "docs": [
              "Policy: block tokens with an active freeze authority."
            ],
            "type": "bool"
          },
          {
            "name": "windowStartTs",
            "docs": [
              "Start of the current rolling hard-cap window (unix seconds)."
            ],
            "type": "i64"
          },
          {
            "name": "spentInWindowQuote",
            "docs": [
              "Quote raw units already spent inside the current rolling window."
            ],
            "type": "u64"
          },
          {
            "name": "pendingSwapActive",
            "docs": [
              "True between `begin_guarded_swap` and `finalize_guarded_swap` — only",
              "ever true for the duration of one transaction (atomically reverted",
              "otherwise), because finalize must exist in the same transaction."
            ],
            "type": "bool"
          },
          {
            "name": "pendingMode",
            "docs": [
              "Which signer authorized the pending swap (0 autonomous / 1 hardware)."
            ],
            "type": "u8"
          },
          {
            "name": "pendingNonce",
            "docs": [
              "Nonce of the pending swap (equals `nonce` while pending)."
            ],
            "type": "u64"
          },
          {
            "name": "pendingDestMint",
            "docs": [
              "Target SPL mint of the pending swap."
            ],
            "type": "pubkey"
          },
          {
            "name": "pendingMinOut",
            "docs": [
              "Guaranteed minimum destination tokens (raw) for the pending swap."
            ],
            "type": "u64"
          },
          {
            "name": "pendingDestPreBalance",
            "docs": [
              "Destination ATA balance snapshotted before the swap legs ran."
            ],
            "type": "u64"
          },
          {
            "name": "pendingExecutorQuoteAta",
            "docs": [
              "Executor escrow quote ATA snapshot from begin (finalized account check)."
            ],
            "type": "pubkey"
          },
          {
            "name": "pendingAmountIn",
            "docs": [
              "Amount of quote raw units committed to the pending swap."
            ],
            "type": "u64"
          },
          {
            "name": "pendingExpiresAtTs",
            "docs": [
              "Expiry of the pending swap authorization (unix seconds)."
            ],
            "type": "i64"
          },
          {
            "name": "nonce",
            "docs": [
              "Monotonic nonce — `begin_guarded_swap` requires nonce == self.nonce and",
              "finalize increments it, so replaying an old authorization reverts."
            ],
            "type": "u64"
          },
          {
            "name": "initializedAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};

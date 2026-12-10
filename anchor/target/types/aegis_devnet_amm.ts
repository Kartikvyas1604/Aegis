/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/aegis_devnet_amm.json`.
 */
export type AegisDevnetAmm = {
  "address": "DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe",
  "metadata": {
    "name": "aegisDevnetAmm",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Real devnet constant-product SPL AMM (Safe + Risky pools) for AEGIS flash-guard swaps"
  },
  "instructions": [
    {
      "name": "faucetAirdrop",
      "docs": [
        "Permissionless capped airdrop of real SPL tokens to any devnet wallet."
      ],
      "discriminator": [
        157,
        176,
        63,
        93,
        44,
        78,
        179,
        110
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "faucetAuthority",
          "writable": true
        },
        {
          "name": "mint",
          "docs": [
            "Writable: the token program debits the mint supply on mint_to."
          ],
          "writable": true,
          "relations": [
            "faucetAuthority"
          ]
        },
        {
          "name": "recipientAta",
          "docs": [
            "Recipient's real token account (created on first airdrop)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "recipient"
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
                "path": "mint"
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
          "name": "recipient"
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
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initFaucetMint",
      "docs": [
        "Creates a real devnet SPL mint whose mint authority is this program's",
        "capped faucet PDA (freeze authority: none, immutable). This is the",
        "honest devnet-only way to give judges with $0 mainnet funds REAL SPL",
        "tokens — a bounded, permissionless test token documented in README,",
        "not an unbounded mock."
      ],
      "discriminator": [
        182,
        118,
        34,
        100,
        18,
        140,
        173,
        8
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "faucetAuthority",
          "docs": [
            "Faucet authority PDA — also the mint authority of the created mint."
          ],
          "writable": true
        },
        {
          "name": "mint",
          "docs": [
            "Real SPL mint: authority = faucet PDA, NO freeze authority."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "decimals",
          "type": "u8"
        },
        {
          "name": "cap",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initPool",
      "docs": [
        "Creates the constant-product pool PDA with two real SPL reserve token",
        "accounts and initial liquidity funded by a provider wallet. Canonical",
        "mint ordering (mint_a < mint_b) keeps the pool address deterministic."
      ],
      "discriminator": [
        116,
        233,
        199,
        204,
        115,
        159,
        171,
        36
      ],
      "accounts": [
        {
          "name": "provider",
          "writable": true,
          "signer": true
        },
        {
          "name": "pool",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108
                ]
              },
              {
                "kind": "account",
                "path": "mintA"
              },
              {
                "kind": "account",
                "path": "mintB"
              }
            ]
          }
        },
        {
          "name": "mintA"
        },
        {
          "name": "mintB"
        },
        {
          "name": "reserveA",
          "docs": [
            "Pool-owned reserve PDA for mint_a (token account whose address is the",
            "[\"reserve\", pool, mint] PDA and whose `owner` field is the pool PDA)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  115,
                  101,
                  114,
                  118,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "pool"
              },
              {
                "kind": "account",
                "path": "mintA"
              }
            ]
          }
        },
        {
          "name": "reserveB",
          "docs": [
            "Pool-owned reserve PDA for mint_b."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  115,
                  101,
                  114,
                  118,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "pool"
              },
              {
                "kind": "account",
                "path": "mintB"
              }
            ]
          }
        },
        {
          "name": "providerAtaA",
          "writable": true
        },
        {
          "name": "providerAtaB",
          "writable": true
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
          "name": "initAmountA",
          "type": "u64"
        },
        {
          "name": "initAmountB",
          "type": "u64"
        }
      ]
    },
    {
      "name": "swap",
      "docs": [
        "Real constant-product swap: `x * y = k` with the fee taken on input.",
        "The input must come from the caller's own token account; the output",
        "goes wherever the caller directs (including a vault PDA's ATA, which",
        "is exactly how the AegisVault flash-guard swap leg settles)."
      ],
      "discriminator": [
        248,
        198,
        158,
        145,
        225,
        117,
        135,
        200
      ],
      "accounts": [
        {
          "name": "user",
          "docs": [
            "The swap driver — must own the input token account."
          ],
          "signer": true
        },
        {
          "name": "pool",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  111,
                  108
                ]
              },
              {
                "kind": "account",
                "path": "pool.mintA",
                "account": "ammPool"
              },
              {
                "kind": "account",
                "path": "pool.mintB",
                "account": "ammPool"
              }
            ]
          }
        },
        {
          "name": "userInAta",
          "writable": true
        },
        {
          "name": "userOutAta",
          "docs": [
            "Output token account — owned by the caller or by a vault PDA (used by",
            "the AegisVault flash-guard swap leg to pay the vault's own ATA)."
          ],
          "writable": true
        },
        {
          "name": "reserveInAta",
          "docs": [
            "Pool reserve the input lands in (PDA-verified: [\"reserve\", pool, mint])."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  115,
                  101,
                  114,
                  118,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "pool"
              },
              {
                "kind": "account",
                "path": "userInAta.mint",
                "account": "tokenAccount"
              }
            ]
          }
        },
        {
          "name": "reserveOutAta",
          "docs": [
            "Pool reserve the output is paid from (PDA-verified)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  115,
                  101,
                  114,
                  118,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "pool"
              },
              {
                "kind": "account",
                "path": "userOutAta.mint",
                "account": "tokenAccount"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "direction",
          "type": "u8"
        },
        {
          "name": "amountIn",
          "type": "u64"
        },
        {
          "name": "minOut",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "ammPool",
      "discriminator": [
        54,
        82,
        185,
        138,
        179,
        191,
        211,
        169
      ]
    },
    {
      "name": "faucetAuthority",
      "discriminator": [
        241,
        218,
        252,
        162,
        37,
        25,
        187,
        113
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "invalidFaucetKind",
      "msg": "Invalid faucet kind (0 = safe, 1 = risky)"
    },
    {
      "code": 6001,
      "name": "invalidDecimals",
      "msg": "Decimals must be between 1 and 9"
    },
    {
      "code": 6002,
      "name": "faucetCapExhausted",
      "msg": "Faucet total supply cap exhausted"
    },
    {
      "code": 6003,
      "name": "zeroAmount",
      "msg": "Amount must be greater than zero"
    },
    {
      "code": 6004,
      "name": "overflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6005,
      "name": "mintOrdering",
      "msg": "Mints must be provided in canonical ascending order (mint_a < mint_b)"
    },
    {
      "code": 6006,
      "name": "invalidDirection",
      "msg": "Invalid swap direction (0 = a to b, 1 = b to a)"
    },
    {
      "code": 6007,
      "name": "slippageExceeded",
      "msg": "Output amount below the guaranteed minimum out (slippage)"
    },
    {
      "code": 6008,
      "name": "insufficientReserves",
      "msg": "Pool reserve too small to satisfy the trade"
    },
    {
      "code": 6009,
      "name": "mintMismatch",
      "msg": "Token account mint/owner mismatch"
    },
    {
      "code": 6010,
      "name": "accountMismatch",
      "msg": "Unexpected token account for the pool reserve"
    }
  ],
  "types": [
    {
      "name": "ammPool",
      "docs": [
        "Constant-product pool PDA: seeds `[\"pool\", mint_a, mint_b]` (mint_a < mint_b)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "mintA",
            "type": "pubkey"
          },
          {
            "name": "mintB",
            "type": "pubkey"
          },
          {
            "name": "reserveA",
            "docs": [
              "Real reserve balances, cached from the actual token accounts."
            ],
            "type": "u64"
          },
          {
            "name": "reserveB",
            "type": "u64"
          },
          {
            "name": "feeBps",
            "type": "u16"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "faucetAuthority",
      "docs": [
        "Faucet authority PDA: seeds `[\"faucet\", kind]` — the mint authority for",
        "devnet demo tokens. kind 0 = Safe (USDC-like), kind 1 = Risky."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "decimals",
            "type": "u8"
          },
          {
            "name": "cap",
            "type": "u64"
          },
          {
            "name": "minted",
            "type": "u64"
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

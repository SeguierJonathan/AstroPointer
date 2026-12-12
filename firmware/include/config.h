#pragma once

#define FIRMWARE_VERSION "0.3.0"

// --- Wi-Fi ---
// Mode point d'accès : l'ESP32 crée son propre réseau.
#define AP_SSID     "AstroPointer"
#define AP_PASSWORD "astropointer"   // 8 caractères minimum
// Mode réseau maison : identifiants saisis depuis l'interface (stockés en mémoire).
// Si la connexion échoue pendant ce délai, l'ESP32 repasse en point d'accès.
#define STA_TIMEOUT_MS 15000
// Nom sur le réseau : http://astropointer.local
#define HOSTNAME "astropointer"
// Bouton BOOT maintenu au démarrage = point d'accès forcé (secours)
#define FORCE_AP_PIN 0

// --- Broches ULN2003 (IN1, IN2, IN3, IN4) ---
#define AZ_IN1  16
#define AZ_IN2  17
#define AZ_IN3  18
#define AZ_IN4  19

#define ALT_IN1 25
#define ALT_IN2 26
#define ALT_IN3 27
#define ALT_IN4 14

// --- Mécanique ---
// 28BYJ-48 en demi-pas : ~4076 pas / tour d'axe de sortie
#define MOTOR_STEPS_PER_REV 4076.0f
// Rapport de démultiplication ajouté (poulies/engrenages). 1.0 = moteur en direct.
#define AZ_GEAR_RATIO   1.0f
#define ALT_GEAR_RATIO  1.0f

#define MAX_SPEED_STEPS 800.0f   // pas/s (~12 tr/min)
#define ACCEL_STEPS     400.0f   // pas/s²

// Limites de hauteur (degrés)
#define ALT_MIN -10.0f
#define ALT_MAX  90.0f

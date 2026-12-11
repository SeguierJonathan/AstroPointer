// AstroPointer — firmware ESP32
// Reçoit des consignes JSON par WebSocket et pilote deux 28BYJ-48 (azimut / hauteur).

#include <Arduino.h>
#include <WiFi.h>
#include <WebSocketsServer.h>
#include <ArduinoJson.h>
#include <AccelStepper.h>
#include "config.h"

// HALF4WIRE avec l'ordre IN1, IN3, IN2, IN4 requis par le 28BYJ-48
AccelStepper azMotor(AccelStepper::HALF4WIRE, AZ_IN1, AZ_IN3, AZ_IN2, AZ_IN4);
AccelStepper altMotor(AccelStepper::HALF4WIRE, ALT_IN1, ALT_IN3, ALT_IN2, ALT_IN4);

WebSocketsServer ws(WS_PORT);

const float AZ_STEPS_PER_DEG  = MOTOR_STEPS_PER_REV * AZ_GEAR_RATIO / 360.0f;
const float ALT_STEPS_PER_DEG = MOTOR_STEPS_PER_REV * ALT_GEAR_RATIO / 360.0f;

// Suivi en vitesse continue : true = runSpeed(), false = run() vers une cible
bool azSpeedMode = false;
bool altSpeedMode = false;

float azDeg()  { return azMotor.currentPosition() / AZ_STEPS_PER_DEG; }
float altDeg() { return altMotor.currentPosition() / ALT_STEPS_PER_DEG; }
bool isMoving() {
  return azSpeedMode || altSpeedMode ||
         azMotor.distanceToGo() != 0 || altMotor.distanceToGo() != 0;
}

void sendStatus(int8_t client = -1) {
  JsonDocument doc;
  doc["type"] = "status";
  doc["az"] = azDeg();
  doc["alt"] = altDeg();
  doc["moving"] = isMoving();
  String out;
  serializeJson(doc, out);
  if (client < 0) ws.broadcastTXT(out);
  else ws.sendTXT(client, out);
}

void sendError(uint8_t client, const char *msg) {
  JsonDocument doc;
  doc["type"] = "error";
  doc["msg"] = msg;
  String out;
  serializeJson(doc, out);
  ws.sendTXT(client, out);
}

// Chemin le plus court en azimut (évite un tour complet pour passer de 359° à 1°)
long azTargetSteps(float targetDeg) {
  float delta = fmodf(targetDeg - azDeg(), 360.0f);
  if (delta > 180.0f) delta -= 360.0f;
  if (delta < -180.0f) delta += 360.0f;
  return azMotor.currentPosition() + lroundf(delta * AZ_STEPS_PER_DEG);
}

void handleCommand(uint8_t client, const char *payload) {
  JsonDocument doc;
  if (deserializeJson(doc, payload)) { sendError(client, "JSON invalide"); return; }
  const char *cmd = doc["cmd"] | "";

  if (!strcmp(cmd, "goto")) {
    float alt = doc["alt"] | altDeg();
    if (alt < ALT_MIN || alt > ALT_MAX) { sendError(client, "alt hors limites"); return; }
    azSpeedMode = altSpeedMode = false;
    azMotor.enableOutputs(); altMotor.enableOutputs();
    azMotor.moveTo(azTargetSteps(doc["az"] | azDeg()));
    altMotor.moveTo(lroundf(alt * ALT_STEPS_PER_DEG));
  } else if (!strcmp(cmd, "jog")) {
    const char *axis = doc["axis"] | "";
    float deg = doc["deg"] | 0.0f;
    if (!strcmp(axis, "az"))  { azSpeedMode = false;  azMotor.enableOutputs();  azMotor.move(lroundf(deg * AZ_STEPS_PER_DEG)); }
    if (!strcmp(axis, "alt")) { altSpeedMode = false; altMotor.enableOutputs(); altMotor.move(lroundf(deg * ALT_STEPS_PER_DEG)); }
  } else if (!strcmp(cmd, "speed")) {
    const char *axis = doc["axis"] | "";
    float dps = doc["dps"] | 0.0f;
    if (!strcmp(axis, "az"))  { azSpeedMode = true;  azMotor.enableOutputs();  azMotor.setSpeed(dps * AZ_STEPS_PER_DEG); }
    if (!strcmp(axis, "alt")) { altSpeedMode = true; altMotor.enableOutputs(); altMotor.setSpeed(dps * ALT_STEPS_PER_DEG); }
  } else if (!strcmp(cmd, "stop")) {
    azSpeedMode = altSpeedMode = false;
    azMotor.setCurrentPosition(azMotor.currentPosition());   // arrêt net
    altMotor.setCurrentPosition(altMotor.currentPosition());
  } else if (!strcmp(cmd, "sync")) {
    azSpeedMode = altSpeedMode = false;
    azMotor.setCurrentPosition(lroundf((doc["az"] | 0.0f) * AZ_STEPS_PER_DEG));
    altMotor.setCurrentPosition(lroundf((doc["alt"] | 0.0f) * ALT_STEPS_PER_DEG));
  } else if (!strcmp(cmd, "release")) {
    azSpeedMode = altSpeedMode = false;
    azMotor.disableOutputs(); altMotor.disableOutputs();
  } else if (strcmp(cmd, "status")) {
    sendError(client, "commande inconnue");
    return;
  }
  sendStatus(client);
}

void onWsEvent(uint8_t client, WStype_t type, uint8_t *payload, size_t len) {
  switch (type) {
    case WStype_CONNECTED:
      Serial.printf("[ws] client %u connecté\n", client);
      sendStatus(client);
      break;
    case WStype_DISCONNECTED:
      Serial.printf("[ws] client %u déconnecté\n", client);
      break;
    case WStype_TEXT:
      handleCommand(client, (const char *)payload);
      break;
    default:
      break;
  }
}

void setup() {
  Serial.begin(115200);

  for (AccelStepper *m : {&azMotor, &altMotor}) {
    m->setMaxSpeed(MAX_SPEED_STEPS);
    m->setAcceleration(ACCEL_STEPS);
  }

  WiFi.softAP(AP_SSID, AP_PASSWORD);
  Serial.printf("Point d'accès %s — IP %s\n", AP_SSID, WiFi.softAPIP().toString().c_str());

  ws.begin();
  ws.onEvent(onWsEvent);
}

void loop() {
  ws.loop();

  if (azSpeedMode) azMotor.runSpeed(); else azMotor.run();
  if (altSpeedMode) altMotor.runSpeed(); else altMotor.run();

  // Statut périodique pendant les mouvements
  static uint32_t lastStatus = 0;
  if (isMoving() && millis() - lastStatus > 200) {
    lastStatus = millis();
    sendStatus();
  }
}

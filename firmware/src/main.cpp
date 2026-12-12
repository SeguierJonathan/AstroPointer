// AstroPointer — firmware ESP32
//
// Rôle : point central du système.
//  • sert l'interface de pilotage (fichiers web/ en LittleFS) sur http://<esp>/
//  • WebSocket sur /ws : le téléphone fixé sur la monture envoie orientation + GPS,
//    les appareils de pilotage (PC, tablette…) envoient des commandes et reçoivent tout
//  • pilote les deux 28BYJ-48 (azimut / hauteur)
//  • Wi-Fi : point d'accès, ou réseau maison avec repli automatique en point d'accès
//
// Protocole : docs/protocole.md

#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <ESPAsyncWebServer.h>
#include <ArduinoJson.h>
#include <AccelStepper.h>
#include <map>
#include "config.h"

// ───────────── Moteurs ─────────────
// HALF4WIRE avec l'ordre IN1, IN3, IN2, IN4 requis par le 28BYJ-48
AccelStepper azMotor(AccelStepper::HALF4WIRE, AZ_IN1, AZ_IN3, AZ_IN2, AZ_IN4);
AccelStepper altMotor(AccelStepper::HALF4WIRE, ALT_IN1, ALT_IN3, ALT_IN2, ALT_IN4);

const float AZ_STEPS_PER_DEG  = MOTOR_STEPS_PER_REV * AZ_GEAR_RATIO / 360.0f;
const float ALT_STEPS_PER_DEG = MOTOR_STEPS_PER_REV * ALT_GEAR_RATIO / 360.0f;

bool azSpeedMode = false;   // true = vitesse continue (runSpeed), false = vers une cible (run)
bool altSpeedMode = false;

float azDeg()  { return azMotor.currentPosition() / AZ_STEPS_PER_DEG; }
float altDeg() { return altMotor.currentPosition() / ALT_STEPS_PER_DEG; }
bool isMoving() {
  return azSpeedMode || altSpeedMode || azMotor.distanceToGo() != 0 || altMotor.distanceToGo() != 0;
}

// Chemin le plus court en azimut (évite un tour complet pour passer de 359° à 1°)
long azTargetSteps(float targetDeg) {
  float delta = fmodf(targetDeg - azDeg(), 360.0f);
  if (delta > 180.0f) delta -= 360.0f;
  if (delta < -180.0f) delta += 360.0f;
  return azMotor.currentPosition() + lroundf(delta * AZ_STEPS_PER_DEG);
}

// ───────────── Réseau ─────────────
AsyncWebServer server(80);
AsyncWebSocket ws("/ws");
Preferences prefs;

enum Role : uint8_t { ROLE_UNKNOWN, ROLE_PHONE, ROLE_CONTROLLER };
std::map<uint32_t, Role> roles;       // id client WebSocket → rôle (manipulé seulement dans loop())

String wifiMode = "ap";               // mode effectif : "ap" ou "sta"
String wifiSsid;                      // réseau affiché à l'utilisateur
String lastGps;                       // dernier message GPS du téléphone, renvoyé aux nouveaux pilotes
String lastCamera;                    // dernières capacités de l'appareil photo du téléphone
uint32_t lastPhoneMsg = 0;
uint32_t restartAt = 0;

// Les évènements WebSocket arrivent dans la tâche réseau : on les met en file
// et on les traite dans loop(), seul endroit qui touche aux moteurs.
enum EvType : uint8_t { EV_CONNECT, EV_DISCONNECT, EV_TEXT };
struct WsEvent { EvType type; uint32_t client; char *text; };
QueueHandle_t eventQueue;

void onWsEvent(AsyncWebSocket *, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
  WsEvent ev{EV_TEXT, client->id(), nullptr};
  if (type == WS_EVT_CONNECT) ev.type = EV_CONNECT;
  else if (type == WS_EVT_DISCONNECT) ev.type = EV_DISCONNECT;
  else if (type == WS_EVT_DATA) {
    auto *info = (AwsFrameInfo *)arg;
    if (!info->final || info->index != 0 || info->len != len || info->opcode != WS_TEXT) return; // messages courts uniquement
    ev.text = (char *)malloc(len + 1);
    if (!ev.text) return;
    memcpy(ev.text, data, len);
    ev.text[len] = 0;
  } else return;
  if (xQueueSend(eventQueue, &ev, 0) != pdTRUE) free(ev.text);
}

void sendTo(uint32_t client, JsonDocument &doc) {
  String out;
  serializeJson(doc, out);
  ws.text(client, out);
}

void sendToControllers(const String &msg) {
  for (auto &[id, role] : roles)
    if (role == ROLE_CONTROLLER) ws.text(id, msg);
}

bool phoneConnected() {
  for (auto &[id, role] : roles) if (role == ROLE_PHONE) return true;
  return false;
}

/** Transmet un message tel quel au(x) téléphone(s). Faux si aucun n'est connecté. */
bool sendToPhone(const char *msg) {
  bool sent = false;
  for (auto &[id, role] : roles)
    if (role == ROLE_PHONE) { ws.text(id, msg); sent = true; }
  return sent;
}

int controllerCount() {
  int n = 0;
  for (auto &[id, role] : roles) if (role == ROLE_CONTROLLER) n++;
  return n;
}

void broadcastStatus() {
  JsonDocument doc;
  doc["type"] = "status";
  doc["az"] = azDeg();
  doc["alt"] = altDeg();
  doc["moving"] = isMoving();
  doc["phone"] = phoneConnected();
  doc["controllers"] = controllerCount();
  String out;
  serializeJson(doc, out);
  ws.textAll(out);
}

void sendInfo(uint32_t client) {
  JsonDocument doc;
  doc["type"] = "info";
  doc["version"] = FIRMWARE_VERSION;
  doc["mode"] = wifiMode;
  doc["ssid"] = wifiSsid;
  doc["ip"] = wifiMode == "sta" ? WiFi.localIP().toString() : WiFi.softAPIP().toString();
  doc["host"] = String(HOSTNAME) + ".local";
  doc["savedMode"] = prefs.getString("mode", "ap");
  doc["savedSsid"] = prefs.getString("ssid", "");
  sendTo(client, doc);
}

void sendError(uint32_t client, const char *msg) {
  JsonDocument doc;
  doc["type"] = "error";
  doc["msg"] = msg;
  sendTo(client, doc);
}

// ───────────── Commandes ─────────────
void handleCommand(uint32_t client, JsonDocument &doc) {
  const char *cmd = doc["cmd"] | "";

  if (!strcmp(cmd, "goto")) {
    float alt = doc["alt"] | altDeg();
    if (alt < ALT_MIN || alt > ALT_MAX) { sendError(client, "hauteur hors limites"); return; }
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
  } else if (!strcmp(cmd, "wifi")) {
    String mode = doc["mode"] | "ap";
    String ssid = doc["ssid"] | "";
    if (mode == "sta" && ssid.isEmpty()) { sendError(client, "nom du réseau manquant"); return; }
    prefs.putString("mode", mode == "sta" ? "sta" : "ap");
    prefs.putString("ssid", ssid);
    if (!doc["pass"].isNull()) prefs.putString("pass", doc["pass"] | "");
    JsonDocument ok;
    ok["type"] = "restarting";
    ok["mode"] = mode;
    sendTo(client, ok);
    restartAt = millis() + 1500;
    return;
  } else if (!strcmp(cmd, "restart")) {
    restartAt = millis() + 500;
    return;
  } else if (!strcmp(cmd, "info")) {
    sendInfo(client);
    return;
  } else if (strcmp(cmd, "status")) {
    sendError(client, "commande inconnue");
    return;
  }
  broadcastStatus();
}

void handleEvent(const WsEvent &ev) {
  if (ev.type == EV_CONNECT) { roles[ev.client] = ROLE_UNKNOWN; return; }
  if (ev.type == EV_DISCONNECT) { roles.erase(ev.client); broadcastStatus(); return; }

  // Messages fréquents du téléphone : relais direct, sans décodage complet
  Role role = roles.count(ev.client) ? roles[ev.client] : ROLE_UNKNOWN;
  if (role == ROLE_PHONE) {
    lastPhoneMsg = millis();
    if (strstr(ev.text, "\"type\":\"gps\"")) lastGps = ev.text;
    else if (strstr(ev.text, "\"type\":\"camera\"")) lastCamera = ev.text;
    sendToControllers(ev.text);
    return;
  }

  // Commandes d'un pilote destinées au téléphone (appareil photo) : relais direct
  if (role != ROLE_PHONE && strstr(ev.text, "\"to\":\"phone\"")) {
    if (!sendToPhone(ev.text)) {
      JsonDocument err;
      err["type"] = "error";
      err["msg"] = "téléphone non connecté";
      sendTo(ev.client, err);
    }
    return;
  }

  JsonDocument doc;
  if (deserializeJson(doc, ev.text)) { sendError(ev.client, "JSON invalide"); return; }
  const char *type = doc["type"] | "";
  if (!strcmp(type, "hello")) {
    const char *r = doc["role"] | "";
    roles[ev.client] = !strcmp(r, "phone") ? ROLE_PHONE : ROLE_CONTROLLER;
    Serial.printf("[ws] client %u : %s\n", ev.client, r);
    if (roles[ev.client] == ROLE_CONTROLLER) {
      sendInfo(ev.client);
      if (lastGps.length()) ws.text(ev.client, lastGps);
      if (lastCamera.length() && phoneConnected()) ws.text(ev.client, lastCamera);
    }
    broadcastStatus();
    return;
  }
  if (role == ROLE_UNKNOWN) roles[ev.client] = ROLE_CONTROLLER; // ancien client sans « hello »
  handleCommand(ev.client, doc);
}

// ───────────── Wi-Fi ─────────────
void startAccessPoint() {
  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, AP_PASSWORD);
  wifiMode = "ap";
  wifiSsid = AP_SSID;
  Serial.printf("Point d'accès « %s » — http://%s/\n", AP_SSID, WiFi.softAPIP().toString().c_str());
}

void startWifi() {
  pinMode(FORCE_AP_PIN, INPUT_PULLUP);
  bool forceAp = digitalRead(FORCE_AP_PIN) == LOW;
  String mode = prefs.getString("mode", "ap");
  String ssid = prefs.getString("ssid", "");

  if (forceAp) Serial.println("Bouton BOOT maintenu : point d'accès forcé");
  if (forceAp || mode != "sta" || ssid.isEmpty()) { startAccessPoint(); return; }

  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOSTNAME);
  WiFi.begin(ssid.c_str(), prefs.getString("pass", "").c_str());
  Serial.printf("Connexion au réseau « %s »", ssid.c_str());
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < STA_TIMEOUT_MS) { delay(250); Serial.print('.'); }
  Serial.println();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Échec : repli en point d'accès");
    WiFi.disconnect(true);
    startAccessPoint();
    return;
  }
  wifiMode = "sta";
  wifiSsid = ssid;
  Serial.printf("Connecté — http://%s/ ou http://%s.local/\n", WiFi.localIP().toString().c_str(), HOSTNAME);
}

// ───────────── Démarrage ─────────────
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\nAstroPointer %s\n", FIRMWARE_VERSION);

  for (AccelStepper *m : {&azMotor, &altMotor}) {
    m->setMaxSpeed(MAX_SPEED_STEPS);
    m->setAcceleration(ACCEL_STEPS);
  }

  eventQueue = xQueueCreate(64, sizeof(WsEvent));
  prefs.begin("astropointer", false);
  startWifi();
  WiFi.setSleep(false);   // latence plus faible

  if (MDNS.begin(HOSTNAME)) {
    MDNS.addService("http", "tcp", 80);
    MDNS.addService("astropointer", "tcp", 80);   // découverte par l'app du téléphone
  }

  if (!LittleFS.begin()) Serial.println("LittleFS absent : lancer « pio run -t uploadfs »");
  ws.onEvent(onWsEvent);
  server.addHandler(&ws);
  server.serveStatic("/", LittleFS, "/").setDefaultFile("index.html");
  server.onNotFound([](AsyncWebServerRequest *req) {
    req->send(404, "text/plain; charset=utf-8",
              "Interface absente : envoyer le dossier web/ avec « pio run -t uploadfs ».");
  });
  server.begin();
}

void loop() {
  WsEvent ev;
  while (xQueueReceive(eventQueue, &ev, 0) == pdTRUE) {
    handleEvent(ev);
    free(ev.text);
  }

  if (azSpeedMode) azMotor.runSpeed(); else azMotor.run();
  if (altSpeedMode) altMotor.runSpeed(); else altMotor.run();

  // Statut : 5 fois/s pendant un mouvement, 1 fois/s sinon
  static uint32_t lastStatus = 0;
  static bool wasMoving = false;
  bool moving = isMoving();
  if (millis() - lastStatus > (moving ? 200u : 1000u) || (wasMoving && !moving)) {
    lastStatus = millis();
    broadcastStatus();
  }
  wasMoving = moving;

  static uint32_t lastCleanup = 0;
  if (millis() - lastCleanup > 1000) { lastCleanup = millis(); ws.cleanupClients(); }

  if (restartAt && millis() > restartAt) ESP.restart();
}

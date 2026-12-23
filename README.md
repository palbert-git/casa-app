# Casa

Pantalla para iPhone que muestra el estado de un reloj de [healthchecks.io](https://healthchecks.io): último aviso, cámara y hora de la siguiente alerta.

Es una página estática, sin servidor propio. La llave se escribe en el teléfono y se guarda solo ahí; este repositorio no contiene llaves ni datos.

Cada aviso llega al reloj con un `POST` en JSON: `{"titulo": "Person Detected", "camara": "[01-01 12:00:00] Camara 1"}`.

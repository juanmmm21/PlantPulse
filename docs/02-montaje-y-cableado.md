# 02 · Montaje y cableado

Cómo conectar los sensores al ESP32. No hace falta soldar nada: todo va con cables dupont hembra-hembra directamente entre los pines de los módulos y los del ESP32.

## Mapa de conexiones

Con el ESP32 DevKit V1 **desenchufado del USB**, conecta:

### Sensor de humedad de suelo (capacitivo)

| Pin del sensor | Pin del ESP32 |
|---|---|
| VCC | 3V3 |
| GND | GND |
| AOUT | GPIO 34 |

### DHT22 (módulo de 3 pines) — opcional

| Pin del módulo | Pin del ESP32 |
|---|---|
| `+` / VCC | 3V3 |
| `out` / DATA | GPIO 4 |
| `-` / GND | GND |

> Si compraste el DHT22 "suelto" de 4 patas en vez del módulo, necesita además una resistencia de 10 kΩ entre VCC y DATA. El módulo de 3 pines ya la lleva puesta — por eso la lista de compra recomienda el módulo.

### BH1750 (luz) — opcional

| Pin del módulo | Pin del ESP32 |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SCL | GPIO 22 |
| SDA | GPIO 21 |
| ADDR | sin conectar |

### Esquema completo

```text
                        ┌──────────────────┐
   Sensor suelo         │      ESP32       │        DHT22 (módulo)
  ┌───────────┐         │    DevKit V1     │        ┌───────────┐
  │  VCC ─────┼─────────┤ 3V3          3V3 ├────────┼───── +    │
  │  GND ─────┼─────────┤ GND          GND ├────────┼───── -    │
  │  AOUT ────┼─────────┤ GPIO34     GPIO4 ├────────┼───── out  │
  └───────────┘         │                  │        └───────────┘
                        │                  │         BH1750
                        │              3V3 ├──────────── VCC
                        │              GND ├──────────── GND
                        │           GPIO22 ├──────────── SCL
                        │           GPIO21 ├──────────── SDA
                        └────────┬─────────┘
                                 │ micro-USB → cargador
```

Hay varios GND y 3V3 en la placa: vale cualquiera. Si te quedas corto de pines 3V3, usa la protoboard como regleta (un cable de 3V3 a una fila, y de esa fila a cada sensor).

## Colocación en la maceta

1.  **Clava el sensor de suelo hasta la línea marcada** en la placa (donde acaba la zona rayada), a medio camino entre el tallo y el borde de la maceta. Nunca entierres la parte de arriba donde están los componentes electrónicos.
2.  **El ESP32 fuera de la tierra** y lejos del chorro de riego: pégalo al exterior de la maceta o mételo en una cajita con un agujero para los cables.
3.  El DHT22 mide el aire: déjalo colgando cerca de la planta, no pegado a la tierra húmeda.
4.  El BH1750 mira hacia arriba, donde le dé la misma luz que a la planta.
5.  Riega con cuidado de no mojar la parte electrónica del sensor ni la placa. Si la maceta está en exterior, protege la electrónica de la lluvia (caja estanca o tupper boca abajo).

## Calibración del sensor de suelo

Cada unidad del sensor da valores distintos, así que hay que medir **tus** dos extremos una vez (con el firmware ya flasheado — ver [guía 03](03-puesta-en-marcha.md) — y el monitor serie abierto):

1.  **Seco:** con el sensor al aire y limpio, apunta el valor `raw` que imprime el monitor serie (línea `[suelo] raw=...`). Ese es tu `SOIL_RAW_AIR` (típicamente 2800–3400).
2.  **Mojado:** mete el sensor en un vaso de agua hasta la línea y apunta el `raw`. Ese es tu `SOIL_RAW_WATER` (típicamente 1200–1600).
3.  Escribe ambos valores en `firmware/plantpulse/config.h` y vuelve a subir el firmware.

Con eso, el 0% será "seco total" y el 100% "empapado", y los umbrales de riego de cada planta tendrán sentido.

**Siguiente paso:** [03 · Puesta en marcha](03-puesta-en-marcha.md).

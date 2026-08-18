# 02 · Montaje y cableado

Cómo conectar los sensores al ESP32. No hace falta soldar nada: todo va con cables dupont. Si montas más de un sensor necesitas además una protoboard pequeña, porque el ESP32 solo trae un pin `3V3` y la protoboard hace de regleta para repartirlo.

## Qué placa tienes

Las DevKit de ESP32 vienen en dos anchos, y eso decide el montaje en protoboard:

*   **30 pines** (~2,3 cm de ancho): deja una fila de agujeros libre a cada lado. Cualquier GPIO es alcanzable.
*   **38 pines** (2,54 cm, una pulgada clavada): ocupa la protoboard de lado a lado y **solo deja libre la columna de un borde**. La otra fila del header queda tapada por la propia placa.

Con la de 38 pines, la columna utilizable es la del lado de `3V3` / `EN` / `34` / `GND`, y todas las señales tienen que ir a pines de esa fila del header. Los pines por defecto del firmware están elegidos así, con lo que **las dos placas funcionan sin tocar nada**.

## Mapa de conexiones

### Alimentación (los tres sensores)

El header trae un solo pin `3V3`, así que se convierte en bus con la protoboard: un cable de `3V3` al raíl `+` y otro de `GND` al raíl `−`. A partir de ahí, cada sensor cuelga del raíl.

| Pin del módulo | Va a |
|---|---|
| VCC / `+` | raíl `+` (alimentado desde el `3V3` del ESP32) |
| GND / `−` | raíl `−` (alimentado desde el `GND` del ESP32) |

### Señales

| Sensor | Pin del módulo | Pin del ESP32 |
|---|---|---|
| Humedad de suelo (capacitivo) | AOUT | `GPIO34` |
| DHT22 | `out` / DATA | `GPIO27` |
| BH1750 | SDA | `GPIO25` |
| BH1750 | SCL | `GPIO26` |

El `ADDR` del BH1750 se deja sin conectar.

> Si compraste el DHT22 "suelto" de 4 patas en vez del módulo, necesita además una resistencia de 10 kΩ entre VCC y DATA. El módulo de 3 pines ya la lleva puesta — por eso la lista de compra recomienda el módulo.

### Por qué estos pines y no otros

De la columna accesible (`3V3 EN VP VN 34 35 32 33 25 26 27 14 12 GND 13 D2 D3 CMD 5V`) hay que descartar:

*   **`34`, `35`, `VP` (36) y `VN` (39) son *input-only*.** No pueden poner nada a la salida: valen para el ADC del sensor de suelo y para nada más — ni DHT22 (protocolo bidireccional) ni I2C.
*   **`12` es un pin de *strapping* (MTDI).** Si el ESP32 arranca con ese pin en alto, elige un voltaje de flash equivocado y no bootea. Un módulo con pull-up ahí deja la placa muerta.
*   **`D2`, `D3` y `CMD` van a la flash SPI interna** del módulo (igual que `CLK`, `D0` y `D1` del otro lado). Tocarlos es garantía de que la placa no arranca.

Quedan libres y seguros `32`, `33`, `25`, `26`, `27`, `13` y `14`. Se eligen `25`, `26` y `27` porque están consecutivos en el header, justo debajo del `34` que ya usa el sensor de suelo: cuatro cables seguidos y ninguna duda al montar.

El I2C del ESP32 no está fijado a `21`/`22`: el sketch llama a `Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL)`, así que remapearlo es solo cambiar los `#define` de `config.h`.

### Esquema completo

```text
  ESP32 · fila accesible del header        Protoboard
  ┌────────────┐
  │   3V3      ├──── cable rojo  ────►  raíl +  ●●●●●●●●●●●●●●●
  │   GND      ├──── cable negro ────►  raíl −  ●●●●●●●●●●●●●●●
  │            │                              ▲            ▲
  │   GPIO34   ├──── AOUT ──── [ sensor de suelo ]         │
  │   GPIO27   ├──── out  ──── [ DHT22 ]                   │
  │   GPIO25   ├──── SDA  ──┐                              │
  │   GPIO26   ├──── SCL  ──┴──── [ BH1750 ]               │
  └────────────┘                                           │
        VCC y GND de los tres módulos ─────────────────────┘
```

> Los raíles de un borde de la protoboard **no** están conectados con los del otro borde: usa un solo par y no te líes. Y en las protoboards de 830 puntos los raíles suelen estar cortados por la mitad (se ve el corte en la línea roja o azul); si usas las dos mitades, puentéalas.

> **Cables:** los dupont hembra–hembra solo sirven para ir del ESP32 directamente al sensor, sin protoboard. Para este montaje necesitas 2 macho–macho (los puentes a los raíles) y 10 macho–hembra (punta hembra al pin del módulo, punta macho al agujero).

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

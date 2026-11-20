// Punto de entrada para el hosting (cPanel "Setup Node.js App" / Passenger), que carga los
// archivos de inicio con require(). El sistema usa módulos ES, así que aquí solo se importa.
import('./server/index.js').catch((err) => {
  console.error('No se pudo iniciar el sistema:', err);
  process.exit(1);
});

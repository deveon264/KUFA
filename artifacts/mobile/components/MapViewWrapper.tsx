import React from "react";
import { StyleSheet } from "react-native";
import MapView, { Marker, PROVIDER_DEFAULT } from "react-native-maps";

interface MapViewWrapperProps {
  region: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  };
  onRegionChangeComplete: (region: any) => void;
  onPress: (e: any) => void;
  selectedLocation: { latitude: number; longitude: number } | null;
  searchResults: Array<{ lat: number; lng: number; name: string }>;
  onMarkerDragEnd: (lat: number, lng: number) => void;
  onSearchResultPress: (lat: number, lng: number, name: string) => void;
  style?: any;
}

export default function MapViewWrapper(props: MapViewWrapperProps) {
  return (
    <MapView
      style={[{ flex: 1 }, props.style]}
      provider={PROVIDER_DEFAULT}
      region={props.region}
      onRegionChangeComplete={props.onRegionChangeComplete}
      onPress={props.onPress}
      showsUserLocation
      showsMyLocationButton={false}
    >
      {props.searchResults.map((result, index) => (
        <Marker
          key={`search-${index}`}
          coordinate={{ latitude: result.lat, longitude: result.lng }}
          pinColor="#4ADE80"
          title={result.name.split(",")[0]}
          description={result.name.split(",").slice(1, 3).join(",").trim()}
          onPress={() => props.onSearchResultPress(result.lat, result.lng, result.name)}
        />
      ))}
      {props.selectedLocation && props.searchResults.length === 0 && (
        <Marker
          coordinate={props.selectedLocation}
          draggable
          onDragEnd={(e) => {
            const { latitude, longitude } = e.nativeEvent.coordinate;
            props.onMarkerDragEnd(latitude, longitude);
          }}
        />
      )}
    </MapView>
  );
}
